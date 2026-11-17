// Loads a vault folder into the notes table. Run with `npm run ingest`
// (uses VAULT_PATH, default ./sample-vault) or `npm run ingest -- /path/to/vault`.
//
// Unchanged files (same sha256) are skipped; notes whose files are gone are deleted.
import path from "node:path";
import { pool } from "../src/lib/db";
import { listMarkdownFiles, readVaultFile } from "../src/lib/vault/read";

async function main() {
  const root = path.resolve(process.argv[2] ?? process.env.VAULT_PATH ?? "sample-vault");
  const files = await listMarkdownFiles(root);
  console.log(`found ${files.length} notes in ${root}`);

  const { rows } = await pool.query<{ path: string; content_hash: string }>(
    "SELECT path, content_hash FROM notes",
  );
  const known = new Map(rows.map((r) => [r.path, r.content_hash]));
  const seen = new Set<string>();
  let added = 0, updated = 0, unchanged = 0;

  for (const full of files) {
    const f = await readVaultFile(root, full);
    seen.add(f.path);
    const prev = known.get(f.path);
    if (prev === f.hash) { unchanged++; continue; }
    await pool.query(
      `INSERT INTO notes (path, title, content, content_hash, line_count, word_count, file_mtime)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (path) DO UPDATE SET
         title = EXCLUDED.title, content = EXCLUDED.content, content_hash = EXCLUDED.content_hash,
         line_count = EXCLUDED.line_count, word_count = EXCLUDED.word_count,
         file_mtime = EXCLUDED.file_mtime, indexed_at = now()`,
      [f.path, f.title, f.content, f.hash, f.lineCount, f.wordCount, f.mtime],
    );
    if (prev === undefined) added++; else updated++;
  }

  const gone = [...known.keys()].filter((p) => !seen.has(p));
  if (gone.length) await pool.query("DELETE FROM notes WHERE path = ANY($1)", [gone]);

  console.log(`added ${added}, updated ${updated}, unchanged ${unchanged}, removed ${gone.length}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
