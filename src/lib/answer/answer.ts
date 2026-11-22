// Question → passages → model → checked, cited answer, as a stream of events.
//
//   sources  the numbered passages the model will see (sent first, so the UI
//            can show them while the answer streams)
//   delta    a piece of the answer as the model writes it
//   done     the full answer after the citation check
//   error    something went wrong; the message is safe to show

import type { Pool } from "pg";
import { embedQuery, toVectorLiteral } from "../search/embed";
import { search } from "../search/search";
import { REFUSAL, checkCitations, type CitationCheck } from "./citations";
import { buildPrompt, type Passage } from "./prompt";
import { ProviderError, selectProvider, type Provider } from "./providers";

export type AnswerEvent =
  | { type: "sources"; sources: Passage[] }
  | { type: "delta"; text: string }
  | { type: "done"; answer: CitationCheck; provider: { name: string; model: string }; ms: number }
  | { type: "error"; message: string };

export const MAX_QUESTION_CHARS = 500;
const DEFAULT_PASSAGES = 8;

export async function* answerQuestion(
  pool: Pool,
  question: string,
  opts: { provider?: Provider; limit?: number; signal?: AbortSignal } = {},
): AsyncGenerator<AnswerEvent> {
  const q = question.trim();
  if (!q || q.length > MAX_QUESTION_CHARS) {
    yield { type: "error", message: `Ask a question of 1–${MAX_QUESTION_CHARS} characters.` };
    return;
  }
  const started = Date.now();

  let provider: Provider;
  let passages: Passage[];
  try {
    provider = opts.provider ?? selectProvider();
    passages = await selectPassages(pool, q, opts.limit ?? DEFAULT_PASSAGES);
  } catch (err) {
    console.error("answer: setup failed", err);
    yield { type: "error", message: (err as Error).message };
    return;
  }
  yield { type: "sources", sources: passages };
  const meta = { name: provider.name, model: provider.model };

  // Nothing to ground an answer in: don't let the model improvise.
  if (passages.length === 0) {
    yield { type: "done", answer: checkCitations(REFUSAL, 0), provider: meta, ms: Date.now() - started };
    return;
  }

  const { system, user } = buildPrompt(q, passages);
  let full = "";
  try {
    for await (const text of provider.stream({ system, user, signal: opts.signal })) {
      full += text;
      yield { type: "delta", text };
    }
  } catch (err) {
    if (err instanceof ProviderError) {
      yield { type: "error", message: err.message };
    } else {
      console.error("answer: model call failed", err);
      yield { type: "error", message: "The model call failed. Check the server log for details." };
    }
    return;
  }
  yield { type: "done", answer: checkCitations(full, passages.length), provider: meta, ms: Date.now() - started };
}

/**
 * The top `limit` passages from hybrid search, plus one passage from a note
 * that the top passage links to (if it isn't represented already): the part
 * that makes this Obsidian-aware rather than plain document search.
 */
export async function selectPassages(pool: Pool, question: string, limit: number): Promise<Passage[]> {
  const results = await search(pool, question, { limit });
  if (results.length === 0) return [];

  const top = results[0];
  const notesInResults = new Set(results.map((r) => r.noteId));
  const picks: { chunkId: number; viaLink?: string }[] = results.map((r) => ({ chunkId: r.chunkId }));

  const { rows: linked } = await pool.query<{ noteId: number }>(
    `SELECT l.target_note_id AS "noteId"
       FROM links l
      WHERE l.source_note_id = $1 AND l.line BETWEEN $2 AND $3
        AND l.target_note_id IS NOT NULL AND l.target_note_id <> $1
      ORDER BY l.line, l.id`,
    [top.noteId, top.startLine, top.endLine],
  );
  const target = linked.find((l) => !notesInResults.has(l.noteId));
  if (target) {
    const vector = toVectorLiteral(await embedQuery(question));
    const { rows } = await pool.query<{ id: number }>(
      `SELECT id FROM chunks WHERE note_id = $1
        ORDER BY embedding <=> $2::vector NULLS LAST, chunk_index LIMIT 1`,
      [target.noteId, vector],
    );
    if (rows[0]) picks.push({ chunkId: rows[0].id, viaLink: top.title });
  }

  const { rows } = await pool.query<Omit<Passage, "n" | "viaLink">>(
    `SELECT c.id AS "chunkId", n.id AS "noteId", n.title, c.heading_path AS "headingPath",
            c.start_line AS "startLine", c.end_line AS "endLine", c.text
       FROM chunks c JOIN notes n ON n.id = c.note_id WHERE c.id = ANY($1)`,
    [picks.map((p) => p.chunkId)],
  );
  const byId = new Map(rows.map((r) => [r.chunkId, r]));
  return picks.flatMap((p, i) => {
    const row = byId.get(p.chunkId);
    return row ? [{ n: i + 1, ...row, ...(p.viaLink && { viaLink: p.viaLink }) }] : [];
  });
}
