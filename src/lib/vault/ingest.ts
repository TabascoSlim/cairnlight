import type { Pool, PoolClient } from "pg";
import { EMBEDDING_MODEL, embedPassages, passageText, toVectorLiteral } from "../search/embed";
import { chunkNote } from "./chunk";
import { parseNote } from "./parse";
import { listMarkdownFiles, readVaultFile, type VaultFile } from "./read";

export interface IngestStats {
  found: number;
  added: number;
  updated: number;
  unchanged: number;
  removed: number;
  links: number;
  /** Links to notes that don't exist (yet). Attachment links aren't counted. */
  unresolvedLinks: number;
  /** Links to images, PDFs and other files. Their contents aren't indexed. */
  attachmentLinks: number;
  chunks: number;
  /** Chunks embedded this run: new, changed, or made by a different model. */
  embedded: number;
  /** Notes whose front matter isn't valid YAML, with the parser's message. */
  frontMatterErrors: { path: string; error: string }[];
}

/**
 * Loads a vault folder into Postgres: notes, their links and their chunks.
 * Unchanged files (same sha256) are skipped unless `force` is set; notes whose
 * files are gone are deleted. Links are re-resolved every run, so a link to a
 * note that didn't exist yet starts working once that note is added.
 */
export async function ingestVault(
  pool: Pool,
  root: string,
  { force = false, tagFields = [] }: { force?: boolean; tagFields?: readonly string[] } = {},
): Promise<IngestStats> {
  // The stored hash covers the tag settings too, so changing them re-reads every note.
  // With no extra tag fields it is the plain file hash, as before.
  const hashOf = (file: VaultFile) => (tagFields.length ? `${file.hash}|tags:${tagFields.join(",")}` : file.hash);
  const files = await listMarkdownFiles(root);
  const { rows } = await pool.query<{ path: string; content_hash: string }>("SELECT path, content_hash FROM notes");
  const known = new Map(rows.map((r) => [r.path, r.content_hash]));
  const seen = new Set<string>();
  const stats: IngestStats = {
    found: files.length, added: 0, updated: 0, unchanged: 0, removed: 0,
    links: 0, unresolvedLinks: 0, attachmentLinks: 0, chunks: 0, embedded: 0, frontMatterErrors: [],
  };

  for (const full of files) {
    const read = await readVaultFile(root, full);
    const file = { ...read, hash: hashOf(read) };
    seen.add(file.path);
    const prev = known.get(file.path);
    if (!force && prev === file.hash) {
      stats.unchanged++;
      continue;
    }
    const error = await writeNote(pool, file, tagFields);
    if (error) stats.frontMatterErrors.push({ path: file.path, error });
    if (prev === undefined) stats.added++;
    else stats.updated++;
  }

  const gone = [...known.keys()].filter((p) => !seen.has(p));
  if (gone.length) await pool.query("DELETE FROM notes WHERE path = ANY($1)", [gone]);
  stats.removed = gone.length;

  await resolveLinks(pool);
  stats.embedded = await embedPendingChunks(pool);

  const counts = await pool.query<{ links: string; unresolved: string; attachments: string; chunks: string }>(`
    SELECT (SELECT count(*) FROM links) AS links,
           (SELECT count(*) FROM links WHERE target_note_id IS NULL AND NOT attachment) AS unresolved,
           (SELECT count(*) FROM links WHERE attachment) AS attachments,
           (SELECT count(*) FROM chunks) AS chunks`);
  stats.links = Number(counts.rows[0].links);
  stats.unresolvedLinks = Number(counts.rows[0].unresolved);
  stats.attachmentLinks = Number(counts.rows[0].attachments);
  stats.chunks = Number(counts.rows[0].chunks);
  return stats;
}

/** Upserts one note and replaces its links and chunks, atomically. Returns a front matter error, if any. */
async function writeNote(pool: Pool, file: VaultFile, tagFields: readonly string[]): Promise<string | undefined> {
  const parsed = parseNote(file.content, { tagFields });
  const chunks = chunkNote(file.content, parsed);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO notes (path, title, content, content_hash, line_count, word_count, file_mtime,
                          front_matter, tags, aliases)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (path) DO UPDATE SET
         title = EXCLUDED.title, content = EXCLUDED.content, content_hash = EXCLUDED.content_hash,
         line_count = EXCLUDED.line_count, word_count = EXCLUDED.word_count,
         file_mtime = EXCLUDED.file_mtime, front_matter = EXCLUDED.front_matter,
         tags = EXCLUDED.tags, aliases = EXCLUDED.aliases, indexed_at = now()
       RETURNING id`,
      [
        file.path, file.title, file.content, file.hash, file.lineCount, file.wordCount, file.mtime,
        JSON.stringify(parsed.frontMatter), parsed.tags, parsed.aliases,
      ],
    );
    const noteId = rows[0].id;
    await client.query("DELETE FROM links WHERE source_note_id = $1", [noteId]);
    await client.query("DELETE FROM chunks WHERE note_id = $1", [noteId]);
    await insertLinks(client, noteId, parsed.links);
    await insertChunks(client, noteId, file.title, chunks);
    await client.query("COMMIT");
    return parsed.frontMatterError;
  } catch (err) {
    await client.query("ROLLBACK");
    throw new Error(`ingesting ${file.path} failed: ${(err as Error).message}`);
  } finally {
    client.release();
  }
}

async function insertLinks(client: PoolClient, noteId: number, links: ReturnType<typeof parseNote>["links"]) {
  if (!links.length) return;
  await client.query(
    `INSERT INTO links (source_note_id, target, heading, block, alias, embed, line, attachment)
     SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::boolean[], $7::int[], $8::boolean[])`,
    [
      noteId,
      links.map((l) => l.target),
      links.map((l) => l.heading ?? null),
      links.map((l) => l.block ?? null),
      links.map((l) => l.alias ?? null),
      links.map((l) => l.embed),
      links.map((l) => l.line),
      links.map((l) => l.attachment === true),
    ],
  );
}

async function insertChunks(
  client: PoolClient,
  noteId: number,
  title: string,
  chunks: ReturnType<typeof chunkNote>,
) {
  // heading_path is text[] per row, which unnest can't take as a 2-D array; insert row by row.
  // Embeddings come afterwards (embedPendingChunks), outside the transaction.
  for (const c of chunks) {
    await client.query(
      `INSERT INTO chunks (note_id, chunk_index, heading_path, start_line, end_line, text, word_count, search_tsv)
       VALUES ($1, $2, $3, $4, $5, $6, $7, chunk_search_tsv($8, $3, $6))`,
      [noteId, c.index, c.headingPath, c.startLine, c.endLine, c.text, c.wordCount, title],
    );
  }
}

/**
 * Embeds every chunk that has no embedding yet, or one from a different model,
 * in batches. Kept apart from writeNote so a crash mid-way just leaves some
 * chunks pending for the next run, instead of rolling back their notes.
 */
async function embedPendingChunks(pool: Pool, batchSize = 64): Promise<number> {
  let total = 0;
  for (;;) {
    const { rows } = await pool.query<{ id: number; title: string; heading_path: string[]; text: string }>(
      `SELECT c.id, n.title, c.heading_path, c.text
         FROM chunks c JOIN notes n ON n.id = c.note_id
        WHERE c.embedding IS NULL OR c.embedding_model IS DISTINCT FROM $1
        ORDER BY c.id LIMIT $2`,
      [EMBEDDING_MODEL, batchSize],
    );
    if (rows.length === 0) return total;
    const vectors = await embedPassages(rows.map((r) => passageText(r.title, r.heading_path, r.text)));
    await pool.query(
      `UPDATE chunks c SET embedding = v.embedding::vector, embedding_model = $3
         FROM unnest($1::int[], $2::text[]) AS v(id, embedding)
        WHERE c.id = v.id`,
      [rows.map((r) => r.id), vectors.map(toVectorLiteral), EMBEDDING_MODEL],
    );
    total += rows.length;
  }
}

/**
 * Points each link at a note, the way Obsidian does: by file name ("Irene Adler"),
 * or by path when a folder is given ("Characters/Irene Adler"), case-insensitively,
 * with or without ".md". Aliases don't resolve links in Obsidian, so they don't here.
 * If two notes share a name, the one with the shortest path wins.
 * A link with an empty target ("[[#Heading]]") points at its own note.
 * Attachment links (images, PDFs, ...) never point at a note.
 *
 * Every note gets two lookup keys (title and path without .md), and links are
 * matched to keys with one hash join, so this stays fast on large vaults
 * instead of scanning every note for every link.
 */
async function resolveLinks(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`
      WITH keys AS (
        SELECT DISTINCT ON (key) key, id FROM (
          SELECT lower(title) AS key, id, path FROM notes
          UNION ALL
          SELECT lower(regexp_replace(path, '\\.md$', '', 'i')), id, path FROM notes
        ) k
        ORDER BY key, length(path), path
      ),
      resolved AS (
        SELECT l.id,
               CASE WHEN l.attachment THEN NULL
                    WHEN l.target = '' THEN l.source_note_id
                    ELSE k.id END AS note_id
          FROM links l
          LEFT JOIN keys k ON NOT l.attachment AND l.target <> ''
                          AND k.key = lower(regexp_replace(l.target, '\\.md$', '', 'i'))
      )
      UPDATE links l SET target_note_id = r.note_id
        FROM resolved r
       WHERE r.id = l.id AND l.target_note_id IS DISTINCT FROM r.note_id`);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
