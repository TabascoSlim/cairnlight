// Integration test: runs the real migrations and ingest against a throwaway
// database on the local Postgres (docker compose). Skipped if Postgres isn't up.
import { mkdir, mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, postgresIsUp } from "@/test/db";
import { ingestVault } from "./ingest";

const up = await postgresIsUp();

describe.skipIf(!up)("ingestVault (Postgres)", () => {
  let db: Awaited<ReturnType<typeof createTestDatabase>>;
  let pool: Pool;
  let root: string;
  let notes: typeof import("../notes");

  const write = async (rel: string, content: string) => {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await writeFile(path.join(root, rel), content);
  };
  const idOf = async (title: string) =>
    (await pool.query<{ id: number }>("SELECT id FROM notes WHERE title = $1", [title])).rows[0]?.id;
  const linksFrom = async (title: string) =>
    (
      await pool.query<{ target: string; resolved: string | null }>(
        `SELECT l.target, t.title AS resolved FROM links l
           JOIN notes s ON s.id = l.source_note_id LEFT JOIN notes t ON t.id = l.target_note_id
          WHERE s.title = $1 ORDER BY l.line, l.id`,
        [title],
      )
    ).rows;

  beforeAll(async () => {
    db = await createTestDatabase();
    pool = db.pool;

    // notes.ts uses the app's shared pool, which reads DATABASE_URL when first imported.
    process.env.DATABASE_URL = db.url;
    notes = await import("../notes");

    root = await mkdtemp(path.join(tmpdir(), "cairnlight-ingest-"));
    await write(
      "Home.md",
      [
        "---",
        "tags: [index]",
        "aliases: [Start]",
        "---",
        "# Home",
        "See [[Irene Adler]], [[characters/irene adler|her again]] and [[Irene Adler.md]].",
        "Also [[Mycroft Holmes]] and [[#Home]].",
        "`[[Not A Link]]` #hometag",
      ].join("\n"),
    );
    await write("Characters/Irene Adler.md", "# Irene Adler\n\nBack to [[Home]].\n");
    await write(".obsidian/ignored.md", "[[Home]]");
  });

  afterAll(async () => {
    await (await import("../db")).closePools();
    await db?.drop();
    if (root) await rm(root, { recursive: true, force: true });
  });

  it("loads notes with their tags and aliases", async () => {
    const stats = await ingestVault(pool, root);
    expect(stats).toMatchObject({ found: 2, added: 2, updated: 0, unchanged: 0, removed: 0 });
    const { rows } = await pool.query("SELECT title, path, tags, aliases FROM notes ORDER BY path");
    expect(rows).toEqual([
      { title: "Irene Adler", path: "Characters/Irene Adler.md", tags: [], aliases: [] },
      { title: "Home", path: "Home.md", tags: ["index", "hometag"], aliases: ["Start"] },
    ]);
  });

  it("resolves links by name, folder path and .md, case-insensitively; self-links to the same note", async () => {
    expect(await linksFrom("Home")).toEqual([
      { target: "Irene Adler", resolved: "Irene Adler" },
      { target: "characters/irene adler", resolved: "Irene Adler" },
      { target: "Irene Adler.md", resolved: "Irene Adler" },
      { target: "Mycroft Holmes", resolved: null },
      { target: "", resolved: "Home" },
    ]);
  });

  it("stores chunks with heading paths and line ranges", async () => {
    const { rows } = await pool.query(
      `SELECT heading_path, start_line, end_line FROM chunks c JOIN notes n ON n.id = c.note_id
        WHERE n.title = 'Home' ORDER BY chunk_index`,
    );
    expect(rows).toEqual([{ heading_path: ["Home"], start_line: 5, end_line: 8 }]);
  });

  it("lists backlinks once per linking line, without self-links", async () => {
    const irene = await idOf("Irene Adler");
    const backlinks = await notes.getBacklinks(irene);
    expect(backlinks).toHaveLength(1);
    expect(backlinks[0].title).toBe("Home");
    expect(backlinks[0].mentions).toEqual([
      { line: 6, text: expect.stringContaining("[[Irene Adler]]") },
    ]);
    expect(await notes.getBacklinks(await idOf("Home"))).toEqual([
      { noteId: irene, title: "Irene Adler", mentions: [{ line: 3, text: "Back to [[Home]]." }] },
    ]);
  });

  it("skips unchanged files, and re-parses everything with force", async () => {
    expect(await ingestVault(pool, root)).toMatchObject({ unchanged: 2, updated: 0, added: 0 });
    expect(await ingestVault(pool, root, { force: true })).toMatchObject({ unchanged: 0, updated: 2 });
    expect((await linksFrom("Home")).length).toBe(5); // replaced, not duplicated
  });

  it("resolves a dangling link once its note is added", async () => {
    await write("Characters/Mycroft Holmes.md", "# Mycroft Holmes\nOlder brother.");
    const stats = await ingestVault(pool, root);
    expect(stats).toMatchObject({ added: 1, unchanged: 2, unresolvedLinks: 0 });
    expect((await linksFrom("Home"))[3]).toEqual({ target: "Mycroft Holmes", resolved: "Mycroft Holmes" });
  });

  it("removes deleted notes with their links and chunks, and un-resolves links to them", async () => {
    const ireneId = await idOf("Irene Adler");
    await unlink(path.join(root, "Characters/Irene Adler.md"));
    expect(await ingestVault(pool, root)).toMatchObject({ removed: 1 });
    const left = await pool.query("SELECT count(*)::int AS n FROM chunks WHERE note_id = $1", [ireneId]);
    expect(left.rows[0].n).toBe(0);
    expect((await linksFrom("Home")).slice(0, 3).map((l) => l.resolved)).toEqual([null, null, null]);
  });

  it("reports bad front matter without failing the ingest", async () => {
    await write("Broken.md", "---\ntags: [unclosed\n---\nBody");
    const stats = await ingestVault(pool, root);
    expect(stats.frontMatterErrors).toEqual([{ path: "Broken.md", error: expect.any(String) }]);
    expect(await idOf("Broken")).toBeTypeOf("number");
  });

  it("keeps attachment links apart from missing notes, even when a note has the same name", async () => {
    await write("Board.md", "# Board\n![[whiteboard.png]]\n[[Report.pdf#page=2]]\n[[Nobody]]");
    await write("whiteboard.png.md", "# A note that happens to be named like the image");
    const stats = await ingestVault(pool, root);
    expect(stats.attachmentLinks).toBe(2);
    expect(await linksFrom("Board")).toEqual([
      { target: "whiteboard.png", resolved: null },
      { target: "Report.pdf", resolved: null },
      { target: "Nobody", resolved: null },
    ]);
    const out = await notes.getOutgoingLinks(await idOf("Board"));
    expect(out.map((l) => [l.target, l.attachment])).toEqual([
      ["whiteboard.png", true],
      ["Report.pdf", true],
      ["Nobody", false],
    ]);
    const { rows } = await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM links WHERE target_note_id IS NULL AND NOT attachment AND target = 'Nobody'",
    );
    expect(rows[0].n).toBe(1);
  });

  it("resolves a name shared by two notes to the one with the shortest path", async () => {
    await write("Deep/er/Twin.md", "# Twin (deep)");
    await write("A/Twin.md", "# Twin (shallow)");
    await write("Linker.md", "[[Twin]] and [[deep/er/twin]]");
    await ingestVault(pool, root);
    const { rows } = await pool.query<{ path: string }>(
      `SELECT t.path FROM links l JOIN notes s ON s.id = l.source_note_id JOIN notes t ON t.id = l.target_note_id
        WHERE s.title = 'Linker' ORDER BY l.id`,
    );
    expect(rows.map((r) => r.path)).toEqual(["A/Twin.md", "Deep/er/Twin.md"]);
  });

  it("adds a vault's tag fields as tags, re-reading every note once when the fields change", async () => {
    await write("Speeches/Moon.md", "---\ntags: [speech]\ntopics: [space, Science]\ntone: hopeful\n---\n# Moon\nWe choose to go.");
    const first = await ingestVault(pool, root, { tagFields: ["topics", "tone"] });
    expect(first).toMatchObject({ added: 1, unchanged: 0 });
    expect(first.updated).toBe(first.found - 1);
    const { rows } = await pool.query("SELECT tags FROM notes WHERE title = 'Moon'");
    expect(rows[0].tags).toEqual(["speech", "space", "Science", "hopeful"]);
    expect(await ingestVault(pool, root, { tagFields: ["topics", "tone"] })).toMatchObject({ updated: 0, added: 0 });

    const { notesWithTag, tagCounts, tagsByField } = await import("../search/tags");
    expect((await notesWithTag(pool, "#SPACE")).map((n) => n.title)).toEqual(["Moon"]);
    expect(await notesWithTag(pool, "spac_")).toEqual([]); // typed text is matched literally
    expect(await notesWithTag(pool, "  ")).toEqual([]);
    expect(await tagCounts(pool)).toContainEqual({ tag: "index", notes: 1 });
    expect(await tagsByField(pool, ["topics", "tone"])).toEqual([
      { field: "topics", tags: [{ tag: "Science", notes: 1 }, { tag: "space", notes: 1 }] },
      { field: "tone", tags: [{ tag: "hopeful", notes: 1 }] },
    ]);

    // Dropping the fields goes back to the plain hash, so other vaults' notes are never re-read for nothing.
    expect(await ingestVault(pool, root)).toMatchObject({ updated: first.found, added: 0 });
    expect(await notesWithTag(pool, "space")).toEqual([]);
  });
});
