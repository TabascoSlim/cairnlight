// The MCP server end to end: a real MCP client talks to it over an in-memory
// transport, on a throwaway database, with a stub model for ask_vault.
// Skipped if Postgres isn't running.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, postgresIsUp } from "@/test/db";
import { REFUSAL } from "../answer/citations";
import { createStubProvider } from "../answer/providers";
import { ingestVault } from "../vault/ingest";
import { MAX_RESULT_CHARS, createCairnlightServer, readOnlyPool } from "./server";

const up = await postgresIsUp();

const NOTES: Record<string, string> = {
  "Stories/The Speckled Band.md": [
    "---",
    "tags: [story]",
    "---",
    "# The Speckled Band",
    "",
    "## The solution",
    "Roylott trained a swamp adder to climb down the bell-pull. He is killed by his own snake.",
    "Helen Stoner lived at [[Stoke Moran]] with her stepfather [[Grimesby Roylott]].",
  ].join("\n"),
  "Places/Stoke Moran.md":
    "# Stoke Moran\n\nA crumbling grey manor in Surrey with a cheetah and a baboon in the grounds.\n![[stoke-moran.jpg]]",
  "Characters/Grimesby Roylott.md": [
    "---",
    "aliases: [Dr. Roylott]",
    "tags: [character, role/villain]",
    "---",
    "# Grimesby Roylott",
    "",
    "A violent doctor who lives at [[Stoke Moran]]. He dies in [[The Speckled Band]].",
  ].join("\n"),
  "Long Note.md": "# Long Note\n\n" + "A very long line about nothing in particular. ".repeat(2000),
};

type Text = { type: "text"; text: string };
const textOf = (r: unknown) => ((r as { content: Text[] }).content[0]?.text ?? "") as string;

describe.skipIf(!up)("Cairnlight MCP server", { timeout: 120_000 }, () => {
  let db: Awaited<ReturnType<typeof createTestDatabase>>;
  let root: string;
  let client: Client;

  beforeAll(async () => {
    db = await createTestDatabase();
    root = await mkdtemp(path.join(tmpdir(), "cairnlight-mcp-"));
    for (const [name, text] of Object.entries(NOTES)) {
      await mkdir(path.dirname(path.join(root, name)), { recursive: true });
      await writeFile(path.join(root, name), text);
    }
    await ingestVault(db.pool, root);

    const provider = createStubProvider((req) =>
      req.user.includes("capital of France") ? REFUSAL : "Roylott was killed by his own swamp adder [1].",
    );
    const server = createCairnlightServer({ pool: db.pool, provider: () => provider, version: "0.0.0-test" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "test", version: "1" });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  });

  afterAll(async () => {
    await client?.close();
    await db?.drop();
    if (root) await rm(root, { recursive: true, force: true });
  });

  it("offers exactly four tools, all marked read-only and closed-world", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["ask_vault", "get_note", "list_backlinks", "search_notes"]);
    for (const t of tools) {
      expect(t.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
      expect(t.description?.length).toBeGreaterThan(20);
    }
  });

  describe("search_notes", () => {
    it("returns passages with note title, heading and line numbers", async () => {
      const r = await client.callTool({ name: "search_notes", arguments: { query: "swamp adder bell-pull" } });
      const text = textOf(r);
      expect(r.isError).toBeFalsy();
      expect(text).toMatch(/^1\. The Speckled Band › The solution \(lines 6–8\)/m);
      expect(text).toContain("**swamp**");
      expect(r.structuredContent).toMatchObject({
        results: expect.arrayContaining([expect.objectContaining({ title: "The Speckled Band", startLine: 6, endLine: 8 })]),
      });
    });

    it("filters by tag, including nested tags", async () => {
      const r = await client.callTool({ name: "search_notes", arguments: { query: "Stoke Moran", tag: "role" } });
      const titles = (r.structuredContent as { results: { title: string }[] }).results.map((x) => x.title);
      expect(titles).toEqual(["Grimesby Roylott"]);
    });

    it("says so when nothing matches", async () => {
      // Meaning search always finds its nearest passages, so only a filter can leave nothing.
      const r = await client.callTool({ name: "search_notes", arguments: { query: "adder", tag: "nosuchtag" } });
      expect(textOf(r)).toBe('No passages match "adder" in notes tagged nosuchtag.');
    });

    it("rejects an overlong query or limit", async () => {
      const long = await client.callTool({ name: "search_notes", arguments: { query: "x".repeat(501) } });
      expect(long.isError).toBe(true);
      const big = await client.callTool({ name: "search_notes", arguments: { query: "adder", limit: 500 } });
      expect(big.isError).toBe(true);
    });
  });

  describe("get_note", () => {
    it("finds a note by title, alias or path, ignoring case, with tags and links", async () => {
      for (const name of ["Grimesby Roylott", "dr. roylott", "Characters/Grimesby Roylott.md"]) {
        const r = await client.callTool({ name: "get_note", arguments: { title: name } });
        expect(r.isError).toBeFalsy();
        const text = textOf(r);
        expect(text).toMatch(/^# Grimesby Roylott/);
        expect(text).toContain("Tags: character, role/villain");
        expect(text).toContain("Aliases: Dr. Roylott");
        expect(text).toContain("Links to: Stoke Moran, The Speckled Band");
        expect(text).toContain("7 | A violent doctor");
      }
    });

    it("lists attachments apart from links to notes that don't exist", async () => {
      const text = textOf(await client.callTool({ name: "get_note", arguments: { title: "Stoke Moran" } }));
      expect(text).toContain("Attachments (not searchable): stoke-moran.jpg");
      expect(text).not.toContain("don't exist yet");
    });

    it("suggests close titles when the note doesn't exist", async () => {
      const r = await client.callTool({ name: "get_note", arguments: { title: "Roylott" } });
      expect(r.isError).toBe(true);
      expect(textOf(r)).toMatch(/No note named "Roylott"\. Did you mean: Grimesby Roylott/);
    });

    it("cuts a very long note to the size limit and says so", async () => {
      const r = await client.callTool({ name: "get_note", arguments: { title: "Long Note" } });
      const text = textOf(r);
      expect(text.length).toBeLessThanOrEqual(MAX_RESULT_CHARS + 200);
      expect(text).toMatch(/cut at \d+ of \d+ characters/);
    });
  });

  describe("list_backlinks", () => {
    it("lists the notes that link here, with the linking line", async () => {
      const r = await client.callTool({ name: "list_backlinks", arguments: { title: "Stoke Moran" } });
      const text = textOf(r);
      expect(text).toMatch(/^2 notes link to Stoke Moran/);
      expect(text).toContain("- Grimesby Roylott (line 7): A violent doctor who lives at [[Stoke Moran]].");
      expect(text).toContain("- The Speckled Band (line 8):");
    });

    it("says when nothing links to a note", async () => {
      const r = await client.callTool({ name: "list_backlinks", arguments: { title: "Long Note" } });
      expect(textOf(r)).toBe("No notes link to Long Note.");
    });
  });

  describe("ask_vault", () => {
    it("returns the cited answer and the passages it cites", async () => {
      const r = await client.callTool({ name: "ask_vault", arguments: { question: "How did Roylott die?" } });
      const text = textOf(r);
      expect(r.isError).toBeFalsy();
      expect(text).toMatch(/^Roylott was killed by his own swamp adder \[1\]\./);
      expect(text).toMatch(/\n\nSources:\n\[1\] [^\n]+ \(lines \d+–\d+\)$/);
    });

    it("uses the vault's answer style when it has one", async () => {
      let user = "";
      const styled = createCairnlightServer({
        pool: db.pool,
        version: "0.0.0-test",
        provider: () =>
          createStubProvider((req) => {
            user = req.user;
            return "Roylott died [1].";
          }),
        style: { guidance: "Name the speaker.", byline: () => "Someone, May 1, 2000" },
      });
      const [c, s] = InMemoryTransport.createLinkedPair();
      const styledClient = new Client({ name: "test-styled", version: "1" });
      await Promise.all([styled.connect(s), styledClient.connect(c)]);
      try {
        await styledClient.callTool({ name: "ask_vault", arguments: { question: "How did Roylott die?" } });
        expect(user).toContain("(Someone, May 1, 2000; lines ");
        expect(user).toMatch(/Name the speaker\.\n\nQuestion: How did Roylott die\?$/);
      } finally {
        await styledClient.close();
      }
    });

    it("passes a refusal through as a plain answer", async () => {
      const r = await client.callTool({ name: "ask_vault", arguments: { question: "What is the capital of France?" } });
      expect(textOf(r)).toMatch(/^I don't know based on your notes\./);
    });
  });

  it("uses a read-only database connection that refuses writes", async () => {
    const ro = readOnlyPool(db.url);
    try {
      await expect(ro.query("DELETE FROM notes")).rejects.toThrow(/read-only/);
      const { rows } = await ro.query<{ n: number }>("SELECT count(*)::int AS n FROM notes");
      expect(rows[0].n).toBe(4);
    } finally {
      await ro.end();
    }
  });
});

