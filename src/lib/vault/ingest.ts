import path from "node:path";
import type { Pool, PoolClient } from "pg";
import { IMPORTERS, importerFor } from "../import";
import { listSourceFiles, readSourceFile, type SourceFile } from "../import/files";
import type { ImportedDocument, Importer, Passage } from "../import/passage";
import { EMBEDDING_MODEL, embedPassages, passageText, toVectorLiteral } from "../search/embed";

/** The steps of an import, as named in error reports. */
export type IngestStep = "read" | "import" | "store" | "embed";

/** One file that a step failed on, and why. The rest of the folder is still imported. */
export interface IngestError {
  path: string;
  step: IngestStep;
  reason: string;
}

export interface IngestStats {
  found: number;
  added: number;
  updated: number;
  unchanged: number;
  removed: number;
  /** Files that couldn't be read, imported or stored. A previous version, if any, is kept. */
  failed: number;
  links: number;
  /** Links to notes that don't exist (yet). Attachment links aren't counted. */
  unresolvedLinks: number;
  /** Links to images, PDFs and other files. Their contents aren't indexed. */
  attachmentLinks: number;
  chunks: number;
  /** Chunks embedded this run: new, changed, or made by a different model. */
  embedded: number;
  /** Chunks still without an embedding after this run, because embedding failed. Retried next run. */
  unembedded: number;
  /** Notes whose front matter isn't valid YAML, with the parser's message. They are still imported. */
  frontMatterErrors: { path: string; error: string }[];
  /** Every file a step failed on, in the order they happened. */
  errors: IngestError[];
}

export interface IngestOptions {
  /** Re-import every file even if it hasn't changed. */
  force?: boolean;
  /** Front matter fields whose values also count as tags. */
  tagFields?: readonly string[];
  /** The importers to use; all of them by default. For tests. */
  importers?: readonly Importer[];
  /** Turns passage texts into vectors; the real model by default. For tests. */
  embed?: (texts: string[]) => Promise<number[][]>;
}

const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Loads a folder into Postgres: documents, their links and their passages.
 * Each file goes through the importer for its type (Markdown, plain text);
 * everything after that is the same for every type.
 *
 * Unchanged files (same sha256) are skipped unless `force` is set; documents whose
 * files are gone are deleted. Links are re-resolved every run, so a link to a
 * note that didn't exist yet starts working once that note is added.
 *
 * A file that fails to read, import or store doesn't stop the run: it's listed
 * in `errors` with the step and reason, and its previous version (if any) stays.
 */
export async function ingestVault(
  pool: Pool,
  root: string,
  { force = false, tagFields = [], importers = IMPORTERS, embed = embedPassages }: IngestOptions = {},
): Promise<IngestStats> {
  // The stored hash covers the tag settings too, so changing them re-reads every note.
  // With no extra tag fields it is the plain file hash, as before.
  const hashOf = (file: SourceFile) => (tagFields.length ? `${file.hash}|tags:${tagFields.join(",")}` : file.hash);
  const files = await listSourceFiles(root, importers.flatMap((i) => i.extensions)).catch((err: unknown) => {
    throw new Error(`import: can't list the files in ${root}: ${reasonOf(err)}`);
  });
  const { rows } = await pool.query<{ path: string; content_hash: string }>("SELECT path, content_hash FROM notes");
  const known = new Map(rows.map((r) => [r.path, r.content_hash]));
  const seen = new Set<string>();
  const stats: IngestStats = {
    found: files.length, added: 0, updated: 0, unchanged: 0, removed: 0, failed: 0,
    links: 0, unresolvedLinks: 0, attachmentLinks: 0, chunks: 0, embedded: 0, unembedded: 0,
    frontMatterErrors: [], errors: [],
  };

  for (const full of files) {
    // Counted as seen before anything can fail, so a file that fails keeps its previous version.
    const rel = path.relative(root, full).split(path.sep).join("/");
    seen.add(rel);
    let step: IngestStep = "read";
    try {
      const read = await readSourceFile(root, full);
      const file = { ...read, hash: hashOf(read) };
      const prev = known.get(file.path);
      if (!force && prev === file.hash) {
        stats.unchanged++;
        continue;
      }
      step = "import";
      const importer = importerFor(file.path, importers);
      if (!importer) throw new Error("no importer reads this file type");
      const doc = importer.importFile(file, { tagFields });
      step = "store";
      await writeDocument(pool, doc);
      if (doc.metadataError !== undefined) stats.frontMatterErrors.push({ path: file.path, error: doc.metadataError });
      if (prev === undefined) stats.added++;
      else stats.updated++;
    } catch (err) {
      stats.failed++;
      stats.errors.push({ path: rel, step, reason: reasonOf(err) });
    }
  }

  const gone = [...known.keys()].filter((p) => !seen.has(p));
  if (gone.length) await pool.query("DELETE FROM notes WHERE path = ANY($1)", [gone]);
  stats.removed = gone.length;

  await resolveLinks(pool).catch((err: unknown) => {
    throw new Error(`import: resolving links failed: ${reasonOf(err)}`);
  });
  const embedded = await embedPendingChunks(pool, embed);
  stats.embedded = embedded.count;
  stats.errors.push(...embedded.errors);

  const counts = await pool.query<{ links: string; unresolved: string; attachments: string; chunks: string; unembedded: string }>(`
    SELECT (SELECT count(*) FROM links) AS links,
           (SELECT count(*) FROM links WHERE target_note_id IS NULL AND NOT attachment) AS unresolved,
           (SELECT count(*) FROM links WHERE attachment) AS attachments,
           (SELECT count(*) FROM chunks) AS chunks,
           (SELECT count(*) FROM chunks WHERE embedding IS NULL OR embedding_model IS DISTINCT FROM $1) AS unembedded`,
    [EMBEDDING_MODEL]);
  stats.links = Number(counts.rows[0].links);
  stats.unresolvedLinks = Number(counts.rows[0].unresolved);
  stats.attachmentLinks = Number(counts.rows[0].attachments);
  stats.chunks = Number(counts.rows[0].chunks);
  stats.unembedded = Number(counts.rows[0].unembedded);
  return stats;
}

/** Upserts one document and replaces its links and passages, atomically. */
async function writeDocument(pool: Pool, doc: ImportedDocument): Promise<void> {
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
        doc.path, doc.title, doc.content, doc.hash, doc.lineCount, doc.wordCount, doc.mtime,
        JSON.stringify(doc.metadata), doc.tags, doc.aliases,
      ],
    );
    const noteId = rows[0].id;
    await client.query("DELETE FROM links WHERE source_note_id = $1", [noteId]);
    await client.query("DELETE FROM chunks WHERE note_id = $1", [noteId]);
    await insertLinks(client, noteId, doc.links);
    await insertPassages(client, noteId, doc.title, doc.passages);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function insertLinks(client: PoolClient, noteId: number, links: ImportedDocument["links"]) {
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

async function insertPassages(client: PoolClient, noteId: number, title: string, passages: Passage[]) {
  // heading_path is text[] per row, which unnest can't take as a 2-D array; insert row by row.
  // Embeddings come afterwards (embedPendingChunks), outside the transaction.
  for (const p of passages) {
    // The chunks table stores line ranges only. Pages and sections come with the PDF and Word importers.
    if (p.location.kind !== "lines") {
      throw new Error(`passage ${p.index} has a "${p.location.kind}" location, which can't be stored yet`);
    }
    await client.query(
      `INSERT INTO chunks (note_id, chunk_index, heading_path, start_line, end_line, text, word_count, search_tsv)
       VALUES ($1, $2, $3, $4, $5, $6, $7, chunk_search_tsv($8, $3, $6))`,
      [noteId, p.index, p.headingPath, p.location.start, p.location.end, p.text, p.wordCount, title],
    );
  }
}

/**
 * Embeds every chunk that has no embedding yet, or one from a different model,
 * in batches. Kept apart from writeDocument so a crash mid-way just leaves some
 * chunks pending for the next run, instead of rolling back their notes.
 * If a batch fails, embedding stops there; each file in that batch is listed
 * with the passages that weren't embedded, and they're retried next run.
 */
async function embedPendingChunks(
  pool: Pool,
  embed: (texts: string[]) => Promise<number[][]>,
  batchSize = 64,
): Promise<{ count: number; errors: IngestError[] }> {
  let count = 0;
  for (;;) {
    const { rows } = await pool.query<{ id: number; path: string; chunk_index: number; title: string; heading_path: string[]; text: string }>(
      `SELECT c.id, n.path, c.chunk_index, n.title, c.heading_path, c.text
         FROM chunks c JOIN notes n ON n.id = c.note_id
        WHERE c.embedding IS NULL OR c.embedding_model IS DISTINCT FROM $1
        ORDER BY c.id LIMIT $2`,
      [EMBEDDING_MODEL, batchSize],
    );
    if (rows.length === 0) return { count, errors: [] };
    try {
      const vectors = await embed(rows.map((r) => passageText(r.title, r.heading_path, r.text)));
      if (vectors.length !== rows.length) throw new Error(`got ${vectors.length} vectors for ${rows.length} passages`);
      await pool.query(
        `UPDATE chunks c SET embedding = v.embedding::vector, embedding_model = $3
           FROM unnest($1::int[], $2::text[]) AS v(id, embedding)
          WHERE c.id = v.id`,
        [rows.map((r) => r.id), vectors.map(toVectorLiteral), EMBEDDING_MODEL],
      );
    } catch (err) {
      const byFile = new Map<string, number[]>();
      for (const r of rows) byFile.set(r.path, [...(byFile.get(r.path) ?? []), r.chunk_index]);
      const reason = reasonOf(err);
      return {
        count,
        errors: [...byFile].map(([path, indexes]) => ({
          path,
          step: "embed" as const,
          reason: `${reason} (passage${indexes.length > 1 ? "s" : ""} ${indexes.join(", ")} not embedded)`,
        })),
      };
    }
    count += rows.length;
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
