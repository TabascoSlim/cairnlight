// Question → passages → model → checked, cited answer, as a stream of events.
//
//   rewritten  the follow-up as a question that stands alone (only for
//            follow-ups the model rewrote; search and the answer use it)
//   sources  the numbered passages the model will see (sent first, so the UI
//            can show them while the answer streams)
//   delta    a piece of the answer as the model writes it
//   done     the full answer after the citation check
//   error    something went wrong; the message is safe to show

import type { Pool } from "pg";
import { embedQuery, toVectorLiteral } from "../search/embed";
import { search } from "../search/search";
import { REFUSAL, checkCitations, type CitationCheck } from "./citations";
import { rewriteQuestion, type Turn } from "./followup";
import { MAX_QUESTION_CHARS } from "./limits";
import { buildPrompt, type AnswerStyle, type Passage } from "./prompt";
import { ProviderError, selectProvider, type Provider } from "./providers";

export type AnswerEvent =
  | { type: "rewritten"; question: string }
  | { type: "sources"; sources: Passage[] }
  | { type: "delta"; text: string }
  | { type: "done"; answer: CitationCheck; provider: { name: string; model: string }; ms: number }
  | { type: "error"; message: string };

export { MAX_QUESTION_CHARS };
const DEFAULT_PASSAGES = 8;

export async function* answerQuestion(
  pool: Pool,
  question: string,
  opts: { provider?: Provider; limit?: number; signal?: AbortSignal; history?: Turn[]; style?: AnswerStyle } = {},
): AsyncGenerator<AnswerEvent> {
  const asked = question.trim();
  if (!asked || asked.length > MAX_QUESTION_CHARS) {
    yield { type: "error", message: `Ask a question of 1–${MAX_QUESTION_CHARS} characters.` };
    return;
  }
  const started = Date.now();

  let provider: Provider;
  let q = asked;
  let passages: Passage[];
  try {
    provider = opts.provider ?? selectProvider();
    q = await rewriteQuestion(provider, opts.history ?? [], asked, opts.signal);
    if (q !== asked) yield { type: "rewritten", question: q };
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

  const { system, user } = buildPrompt(q, passages, opts.style);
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

/** No note fills more than this many of the passages sent, so other notes get a say. */
export const MAX_PASSAGES_PER_NOTE = 3;
/** The link step follows links from the notes of this many top passages. */
const LINK_SOURCES = 3;

/**
 * The top `limit` passages from hybrid search, at most MAX_PASSAGES_PER_NOTE
 * from any one note, plus one passage from a linked note: the part that makes
 * this Obsidian-aware rather than plain document search. Links anywhere in the
 * notes of the top passages are followed to notes not already represented, and
 * the linked passage closest in meaning to the question is added.
 */
export async function selectPassages(pool: Pool, question: string, limit: number): Promise<Passage[]> {
  const candidates = await search(pool, question, { limit: Math.min(limit * 3, 50) });
  const perNote = new Map<number, number>();
  const results = candidates.filter((r) => {
    const count = perNote.get(r.noteId) ?? 0;
    if (count >= MAX_PASSAGES_PER_NOTE) return false;
    perNote.set(r.noteId, count + 1);
    return true;
  }).slice(0, limit);
  if (results.length === 0) return [];

  const picks: { chunkId: number; viaLink?: string }[] = results.map((r) => ({ chunkId: r.chunkId }));
  const linkSources = results.slice(0, LINK_SOURCES);
  const vector = toVectorLiteral(await embedQuery(question));
  const { rows: linked } = await pool.query<{ chunkId: number; sourceNoteId: number }>(
    `WITH targets AS (
       SELECT DISTINCT l.target_note_id AS note_id, l.source_note_id
         FROM links l
        WHERE l.source_note_id = ANY($1::int[])
          AND l.target_note_id IS NOT NULL AND l.target_note_id <> l.source_note_id
          AND NOT (l.target_note_id = ANY($2::int[]))
     )
     SELECT c.id AS "chunkId", t.source_note_id AS "sourceNoteId"
       FROM chunks c JOIN targets t ON t.note_id = c.note_id
      ORDER BY c.embedding <=> $3::vector NULLS LAST, c.id
      LIMIT 1`,
    [
      [...new Set(linkSources.map((r) => r.noteId))],
      [...new Set(results.map((r) => r.noteId))],
      vector,
    ],
  );
  if (linked[0]) {
    const via = results.find((r) => r.noteId === linked[0].sourceNoteId)!.title;
    picks.push({ chunkId: linked[0].chunkId, viaLink: via });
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
