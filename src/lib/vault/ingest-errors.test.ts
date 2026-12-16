// Integration test: the import report. A file that fails at one step is listed
// with its path, the step and the reason, and the rest of the folder is still
// imported. Uses a fake embedding so the model isn't loaded.
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, postgresIsUp } from "@/test/db";
import { IMPORTERS } from "../import";
import type { Importer } from "../import/passage";
import { ingestVault } from "./ingest";

const up = await postgresIsUp();
const fakeEmbed = async (texts: string[]) => texts.map(() => Array.from({ length: 384 }, () => 0.01));
const canMakeUnreadable = process.getuid?.() !== 0 && process.platform !== "win32";

describe.skipIf(!up)("ingestVault import report (Postgres)", () => {
  let db: Awaited<ReturnType<typeof createTestDatabase>>;
  let pool: Pool;
  let root: string;
  const write = (rel: string, content: string) => writeFile(path.join(root, rel), content);
  const titles = async () =>
    (await pool.query<{ title: string }>("SELECT title FROM notes ORDER BY title")).rows.map((r) => r.title);

  beforeAll(async () => {
    db = await createTestDatabase();
    pool = db.pool;
    root = await mkdtemp(path.join(tmpdir(), "cairnlight-ingest-errors-"));
  });

  afterAll(async () => {
    if (root) {
      await chmod(path.join(root, "Locked.md"), 0o644).catch(() => {});
      await rm(root, { recursive: true, force: true });
    }
    await db?.drop();
  });

  it("imports .txt files next to Markdown, located by lines", async () => {
    await write("Good.md", "# Good\n\nFine.");
    await write("Plain.txt", "First paragraph.\n\nSecond paragraph.");
    const stats = await ingestVault(pool, root, { embed: fakeEmbed });
    expect(stats).toMatchObject({ found: 2, added: 2, failed: 0, errors: [], unembedded: 0 });
    const { rows } = await pool.query(
      `SELECT n.title, c.heading_path, c.start_line, c.end_line, c.text FROM chunks c
         JOIN notes n ON n.id = c.note_id WHERE n.path = 'Plain.txt'`,
    );
    expect(rows).toEqual([
      { title: "Plain", heading_path: [], start_line: 1, end_line: 3, text: "First paragraph.\n\nSecond paragraph." },
    ]);
  });

  it("lists a file the database refuses, with the store step, and imports the rest", async () => {
    await write("Nul.md", "Text with a \u0000 byte, which Postgres can't store.");
    await write("Later.md", "# Later\n\nStill imported.");
    const stats = await ingestVault(pool, root, { embed: fakeEmbed });
    expect(stats).toMatchObject({ added: 1, failed: 1 });
    expect(stats.errors).toEqual([{ path: "Nul.md", step: "store", reason: expect.stringContaining("0x00") }]);
    expect(await titles()).toEqual(["Good", "Later", "Plain"]);
  });

  it("lists a file an importer throws on, with the import step", async () => {
    const boom: Importer = {
      name: "boom",
      extensions: [".boom"],
      importFile: () => {
        throw new Error("unreadable layout");
      },
    };
    await write("Bad.boom", "anything");
    const stats = await ingestVault(pool, root, { embed: fakeEmbed, importers: [...IMPORTERS, boom] });
    expect(stats.errors).toContainEqual({ path: "Bad.boom", step: "import", reason: "unreadable layout" });
    await rm(path.join(root, "Bad.boom"));
  });

  it.skipIf(!canMakeUnreadable)("lists a file that can't be read, and keeps its previous version", async () => {
    await write("Locked.md", "# Locked\n\nFirst version.");
    await ingestVault(pool, root, { embed: fakeEmbed });
    await write("Locked.md", "# Locked\n\nSecond version.");
    await chmod(path.join(root, "Locked.md"), 0o000);
    const stats = await ingestVault(pool, root, { embed: fakeEmbed });
    await chmod(path.join(root, "Locked.md"), 0o644);
    expect(stats.errors).toContainEqual({ path: "Locked.md", step: "read", reason: expect.stringContaining("EACCES") });
    expect(stats.removed).toBe(0);
    const { rows } = await pool.query("SELECT content FROM notes WHERE path = 'Locked.md'");
    expect(rows[0].content).toContain("First version.");
  });

  it("names the files whose passages couldn't be embedded, and retries them next run", async () => {
    await write("Fresh.md", "# Fresh\n\nNew passage.");
    const failing = async () => {
      throw new Error("model not loaded");
    };
    const stats = await ingestVault(pool, root, { embed: failing });
    expect(stats.errors).toContainEqual({
      path: "Fresh.md",
      step: "embed",
      reason: "model not loaded (passage 0 not embedded)",
    });
    // When the last test ran, Locked.md changed too, so its passage is pending as well.
    const pending = canMakeUnreadable ? 2 : 1;
    expect(stats.unembedded).toBe(pending);
    expect(await ingestVault(pool, root, { embed: fakeEmbed })).toMatchObject({ embedded: pending, unembedded: 0 });
  });
});
