// Hybrid search over chunks: keyword (Postgres full-text) + meaning (pgvector),
// merged with reciprocal rank fusion.
//
// Keyword search ORs the query's words together and ranks by cover density,
// so a natural question ("who sent the orange pips?") still finds passages
// that share only some of its words, and passages with more of them, closer
// together, rank higher. Meaning search ranks by cosine distance between the
// query's embedding and each chunk's. Each returns its top CANDIDATES; fusion
// picks the final `limit`.

import type { Pool } from "pg";
import { embedQuery, toVectorLiteral } from "./embed";
import { reciprocalRankFusion } from "./rrf";

export type SearchMode = "hybrid" | "keyword" | "semantic";

export interface SearchOptions {
  mode?: SearchMode;
  limit?: number;
  /** Only notes with this tag, or a nested tag under it ("role" matches "role/villain"). */
  tag?: string;
}

export interface SearchResult {
  chunkId: number;
  noteId: number;
  title: string;
  path: string;
  headingPath: string[];
  startLine: number;
  endLine: number;
  /** Passage excerpt; matched words are wrapped in HIGHLIGHT_START / HIGHLIGHT_END. */
  snippet: string;
  /** Fused score (hybrid) — higher is better. */
  score: number;
  /** 1-based rank in each list, or null if that search didn't return it. */
  keywordRank: number | null;
  semanticRank: number | null;
}

// Control characters can't appear in notes, so they're safe markers to turn into <mark> later.
export const HIGHLIGHT_START = "\u0001";
export const HIGHLIGHT_END = "\u0002";

const CANDIDATES = 30;
const MAX_QUERY_CHARS = 500;

export async function search(pool: Pool, query: string, options: SearchOptions = {}): Promise<SearchResult[]> {
  const q = query.trim().slice(0, MAX_QUERY_CHARS);
  if (!q) return [];
  const mode = options.mode ?? "hybrid";
  const limit = Math.max(1, Math.min(options.limit ?? 10, 50));
  const tag = options.tag?.trim().replace(/^#/, "") || null;
  const tsquery = toOrTsquery(q);

  const [keywordIds, semanticIds] = await Promise.all([
    mode !== "semantic" && tsquery ? keywordSearch(pool, tsquery, tag) : Promise.resolve([]),
    mode !== "keyword" ? semanticSearch(pool, q, tag) : Promise.resolve([]),
  ]);

  const fused = reciprocalRankFusion([keywordIds, semanticIds]).slice(0, limit);
  if (fused.length === 0) return [];

  const { rows } = await pool.query<Omit<SearchResult, "score" | "keywordRank" | "semanticRank">>(
    `SELECT c.id AS "chunkId", n.id AS "noteId", n.title, n.path, c.heading_path AS "headingPath",
            c.start_line AS "startLine", c.end_line AS "endLine",
            ts_headline('english', c.text, coalesce(to_tsquery('english', $2), ''::tsquery), $3) AS snippet
       FROM chunks c JOIN notes n ON n.id = c.note_id
      WHERE c.id = ANY($1)`,
    [
      fused.map((f) => f.id),
      tsquery ?? "",
      `StartSel=${HIGHLIGHT_START},StopSel=${HIGHLIGHT_END},MinWords=15,MaxWords=35,MaxFragments=2,FragmentDelimiter=" … "`,
    ],
  );
  const byId = new Map(rows.map((r) => [r.chunkId, r]));
  return fused.flatMap((f) => {
    const row = byId.get(f.id);
    return row ? [{ ...row, score: f.score, keywordRank: f.ranks[0], semanticRank: f.ranks[1] }] : [];
  });
}

/**
 * The query's words, OR'd, in to_tsquery syntax: "orange pips" → "orange | pips".
 * Only letters and digits survive, so nothing the user types can break the syntax.
 * Returns null when there are no words. Stopwords are dropped later by Postgres.
 */
export function toOrTsquery(query: string): string | null {
  const words = query.match(/[\p{L}\p{N}]+/gu) ?? [];
  const unique = [...new Set(words.map((w) => w.toLowerCase()))].slice(0, 32);
  return unique.length ? unique.join(" | ") : null;
}

const TAG_FILTER = `($2::text IS NULL OR EXISTS (
  SELECT 1 FROM unnest(n.tags) t WHERE lower(t) = lower($2) OR lower(t) LIKE lower($2) || '/%'))`;

async function keywordSearch(pool: Pool, tsquery: string, tag: string | null): Promise<number[]> {
  const { rows } = await pool.query<{ id: number }>(
    `SELECT c.id
       FROM chunks c JOIN notes n ON n.id = c.note_id, to_tsquery('english', $1) query
      WHERE c.search_tsv @@ query AND ${TAG_FILTER}
      ORDER BY ts_rank_cd(c.search_tsv, query) DESC, c.id
      LIMIT ${CANDIDATES}`,
    [tsquery, tag],
  );
  return rows.map((r) => r.id);
}

async function semanticSearch(pool: Pool, query: string, tag: string | null): Promise<number[]> {
  const vector = toVectorLiteral(await embedQuery(query));
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // With a tag filter, keep scanning the index until enough rows pass it, in exact order.
    await client.query("SET LOCAL hnsw.iterative_scan = strict_order");
    const { rows } = await client.query<{ id: number }>(
      `SELECT c.id
         FROM chunks c JOIN notes n ON n.id = c.note_id
        WHERE c.embedding IS NOT NULL AND ${TAG_FILTER}
        ORDER BY c.embedding <=> $1::vector, c.id
        LIMIT ${CANDIDATES}`,
      [vector, tag],
    );
    await client.query("COMMIT");
    return rows.map((r) => r.id);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
