// Writes every stored note, link and passage of a vault as sorted JSON lines,
// and prints a sha256 of the whole dump. Database ids, embeddings and times
// are left out, so two dumps match when the same files were indexed the same
// way. Used to check that a refactor of the import step changed nothing:
//   node --env-file-if-exists=.env --import tsx scripts/dump-passages.ts --vault=lab-docs out.jsonl
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { closePools, poolFor } from "../src/lib/db";
import { vaultFromArgs } from "./vault-arg";

async function main() {
  const args = process.argv.slice(2);
  const vault = vaultFromArgs(args);
  const out = args.find((a) => !a.startsWith("--"));
  const pool = poolFor(vault);

  const notes = await pool.query(`
    SELECT path, title, content_hash, line_count, word_count, front_matter, tags, aliases
      FROM notes ORDER BY path`);
  const links = await pool.query(`
    SELECT s.path AS source, l.target, l.heading, l.block, l.alias, l.embed, l.line, l.attachment,
           t.path AS resolved
      FROM links l JOIN notes s ON s.id = l.source_note_id LEFT JOIN notes t ON t.id = l.target_note_id
     ORDER BY s.path, l.line, l.target, l.heading NULLS FIRST, l.alias NULLS FIRST`);
  const chunks = await pool.query(`
    SELECT n.path, c.chunk_index, c.heading_path, c.start_line, c.end_line, c.text, c.word_count,
           c.search_tsv::text AS search_tsv, c.embedding_model, c.embedding IS NOT NULL AS embedded
      FROM chunks c JOIN notes n ON n.id = c.note_id
     ORDER BY n.path, c.chunk_index`);

  const lines = [
    ...notes.rows.map((r) => JSON.stringify({ note: r })),
    ...links.rows.map((r) => JSON.stringify({ link: r })),
    ...chunks.rows.map((r) => JSON.stringify({ chunk: r })),
  ];
  const text = lines.join("\n") + "\n";
  if (out) await writeFile(out, text);
  const hash = createHash("sha256").update(text).digest("hex");
  console.log(`${vault.id}: ${notes.rowCount} notes, ${links.rowCount} links, ${chunks.rowCount} passages, sha256 ${hash}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closePools());
