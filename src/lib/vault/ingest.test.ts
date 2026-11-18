// Integration test: runs the real migrations and ingest against a throwaway
// database on the local Postgres (docker compose). Skipped if Postgres isn't up.
import { mkdir, mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../migrate";
import { ingestVault } from "./ingest";

const adminUrl = process.env.DATABASE_URL ?? "postgres://cairnlight:cairnlight@localhost:5433/cairnlight";
const dbName = `cairnlight_test_${process.pid}_${Date.now()}`;
const testUrl = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();

async function postgresIsUp() {
  const probe = new Pool({ connectionString: adminUrl, connectionTimeoutMillis: 1500 });
  try {
    await probe.query("SELECT 1");
    return true;
  } catch {
    return false;
  } finally {
    await probe.end();
  }
}

const up = await postgresIsUp();

describe.skipIf(!up)("ingestVault (Postgres)", () => {
  let admin: Pool;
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
    admin = new Pool({ connectionString: adminUrl });
    await admin.query(`CREATE DATABASE "${dbName}"`);
    pool = new Pool({ connectionString: testUrl });
    await migrate(pool);

    // notes.ts uses the app's shared pool, which reads DATABASE_URL when first imported.
    process.env.DATABASE_URL = testUrl;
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
    await pool?.end();
    const shared = (globalThis as { cairnlightPool?: Pool }).cairnlightPool;
    await shared?.end();
    await admin?.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin?.end();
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
});
