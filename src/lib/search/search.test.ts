// Integration test: real migrations, ingest, local embeddings and search on a
// throwaway database. Skipped if Postgres isn't running.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, postgresIsUp } from "@/test/db";
import { ingestVault } from "../vault/ingest";
import { EMBEDDING_MODEL } from "./embed";
import { HIGHLIGHT_END, HIGHLIGHT_START, search } from "./search";

const up = await postgresIsUp();

const NOTES: Record<string, string> = {
  "Grimesby Roylott.md": [
    "---",
    "tags: [character]",
    "---",
    "# Grimesby Roylott",
    "",
    "## His crime",
    "Roylott trained a swamp adder to climb down the bell-pull and bite whoever slept in the bed. #role/villain",
  ].join("\n"),
  "The Five Orange Pips.md": [
    "# The Five Orange Pips",
    "",
    "## How it ends",
    "Holmes posts five orange pips to Captain James Calhoun of the Lone Star.",
  ].join("\n"),
  "Neville St. Clair.md": [
    "---",
    "tags: [character]",
    "---",
    "# Neville St. Clair",
    "",
    "Neville St. Clair earned more begging as Hugh Boone than as a reporter.",
  ].join("\n"),
  "Hosmer Angel.md": [
    "# Hosmer Angel",
    "",
    "The whispering fiancé with tinted glasses was really the stepfather, James Windibank. #role/villain",
  ].join("\n"),
};

describe.skipIf(!up)("search (Postgres + local embeddings)", { timeout: 120_000 }, () => {
  let db: Awaited<ReturnType<typeof createTestDatabase>>;
  let pool: Pool;
  let root: string;
  const titles = (rs: { title: string }[]) => rs.map((r) => r.title);

  beforeAll(async () => {
    db = await createTestDatabase();
    pool = db.pool;
    root = await mkdtemp(path.join(tmpdir(), "cairnlight-search-"));
    for (const [name, content] of Object.entries(NOTES)) await writeFile(path.join(root, name), content);
    await ingestVault(pool, root);
  });

  afterAll(async () => {
    await db?.drop();
    if (root) await rm(root, { recursive: true, force: true });
  });

  it("ingest embeds every chunk with the current model", async () => {
    const { rows } = await pool.query(
      "SELECT count(*)::int AS total, count(embedding)::int AS embedded, count(*) FILTER (WHERE embedding_model = $1)::int AS current FROM chunks",
      [EMBEDDING_MODEL],
    );
    expect(rows[0].total).toBeGreaterThan(0);
    expect(rows[0]).toEqual({ total: rows[0].total, embedded: rows[0].total, current: rows[0].total });
  });

  it("returns nothing for an empty query", async () => {
    expect(await search(pool, "")).toEqual([]);
    expect(await search(pool, "   ")).toEqual([]);
  });

  it("keyword mode finds an exact rare name", async () => {
    const rs = await search(pool, "Windibank", { mode: "keyword" });
    expect(titles(rs)).toEqual(["Hosmer Angel"]);
    expect(rs[0]).toMatchObject({ keywordRank: 1, semanticRank: null });
  });

  it("keyword mode matches any of the words, ranking more matches higher", async () => {
    const rs = await search(pool, "orange pips for the captain", { mode: "keyword" });
    expect(titles(rs)[0]).toBe("The Five Orange Pips");
  });

  it("keyword mode copes with stopwords and punctuation only", async () => {
    expect(await search(pool, "the of ?!", { mode: "keyword" })).toEqual([]);
    expect(await search(pool, "'); DROP TABLE notes; --", { mode: "keyword" })).toBeInstanceOf(Array);
  });

  it("semantic mode answers a paraphrased question with no shared keywords", async () => {
    const rs = await search(pool, "which businessman was secretly a beggar?", { mode: "semantic" });
    expect(titles(rs)[0]).toBe("Neville St. Clair");
    expect(rs[0]).toMatchObject({ semanticRank: 1, keywordRank: null });
  });

  it("hybrid mode merges both lists and keeps each rank", async () => {
    const rs = await search(pool, "who killed the doctor with a snake?");
    expect(titles(rs)[0]).toBe("Grimesby Roylott");
    const exact = await search(pool, "Windibank");
    expect(exact[0]).toMatchObject({ title: "Hosmer Angel", keywordRank: 1 });
    expect(exact[0].semanticRank).not.toBeNull();
  });

  it("returns where each passage is: note, path, heading path and lines", async () => {
    const [r] = await search(pool, "swamp adder", { mode: "keyword" });
    expect(r).toMatchObject({
      title: "Grimesby Roylott",
      path: "Grimesby Roylott.md",
      headingPath: ["Grimesby Roylott", "His crime"],
      startLine: 6,
      endLine: 7,
    });
    expect(r.noteId).toBeTypeOf("number");
    expect(r.chunkId).toBeTypeOf("number");
  });

  it("marks matched words in the snippet", async () => {
    const [r] = await search(pool, "adder", { mode: "keyword" });
    expect(r.snippet).toContain(`${HIGHLIGHT_START}adder${HIGHLIGHT_END}`);
  });

  it("gives semantic-only results a snippet too", async () => {
    const [r] = await search(pool, "which businessman was secretly a beggar?", { mode: "semantic" });
    expect(r.snippet).toContain("Hugh Boone");
  });

  it("respects the limit", async () => {
    expect(await search(pool, "the", { mode: "semantic", limit: 2 })).toHaveLength(2);
  });

  it("filters by tag, including nested tags under it", async () => {
    const characters = await search(pool, "villain", { tag: "character" });
    expect(new Set(titles(characters))).toEqual(new Set(["Grimesby Roylott", "Neville St. Clair"]));
    const villains = await search(pool, "stepfather", { tag: "role" });
    expect(new Set(titles(villains))).toEqual(new Set(["Hosmer Angel", "Grimesby Roylott"]));
    expect(await search(pool, "stepfather", { tag: "no-such-tag" })).toEqual([]);
  });

  it("re-embeds chunks made by a different model", async () => {
    await pool.query("UPDATE chunks SET embedding_model = 'old-model' WHERE id = (SELECT min(id) FROM chunks)");
    const stats = await ingestVault(pool, root);
    expect(stats.embedded).toBe(1);
    expect((await ingestVault(pool, root)).embedded).toBe(0);
  });
});
