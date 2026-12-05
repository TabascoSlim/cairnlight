// Runs eval questions through the real pipeline: search in all three modes,
// then the full answer path (same code as the Ask page), then the judge.

import { readFile } from "node:fs/promises";
import type { Pool } from "pg";
import { answerQuestion } from "../answer/answer";
import type { Provider } from "../answer/providers";
import type { AnswerStyle } from "../answer/prompt";
import { search, type SearchMode } from "../search/search";
import { judgeAnswer } from "./judge";
import { TOP_K, type Category, type QuestionResult } from "./score";

export interface EvalQuestion {
  id: string;
  category: Category;
  question: string;
  expected_notes: string[];
  expected_answer: string;
  evidence?: { note: string; quote: string }[];
  absent_terms?: string[];
  /** For "conflict" questions: values a right answer gives, and the outdated note's values. */
  current_terms?: string[];
  stale_terms?: string[];
}

export interface QuestionSet {
  status?: string;
  vault: string;
  questions: EvalQuestion[];
}

export async function loadQuestions(file: string): Promise<QuestionSet> {
  return JSON.parse(await readFile(file, "utf8")) as QuestionSet;
}

const MODES: SearchMode[] = ["hybrid", "keyword", "semantic"];

export async function runQuestion(
  pool: Pool,
  q: EvalQuestion,
  opts: { provider: Provider; judge?: Provider; style?: AnswerStyle },
): Promise<QuestionResult> {
  const [hybrid, keyword, semantic] = await Promise.all(
    MODES.map(async (mode) => (await search(pool, q.question, { mode, limit: TOP_K })).map((r) => r.title)),
  );
  const result: QuestionResult = {
    id: q.id,
    category: q.category,
    question: q.question,
    expectedNotes: q.expected_notes,
    retrieval: { hybrid, keyword, semantic },
    context: [],
  };
  if (q.category === "conflict") result.conflict = { current: q.current_terms ?? [], stale: q.stale_terms ?? [] };

  const passages = new Map<number, string>();
  const titles: string[] = [];
  for await (const event of answerQuestion(pool, q.question, { provider: opts.provider, style: opts.style })) {
    if (event.type === "sources") {
      for (const s of event.sources) {
        passages.set(s.n, s.text);
        titles[s.n - 1] = s.title;
      }
      result.context = titles.filter(Boolean);
    } else if (event.type === "done") {
      const a = event.answer;
      result.answer = {
        text: a.text,
        cited: a.cited,
        invalid: a.invalid,
        refused: a.refused,
        uncited: a.uncited,
        citedTitles: a.cited.map((n) => titles[n - 1]).filter(Boolean),
        ms: event.ms,
      };
    } else if (event.type === "error") {
      result.error = event.message;
    }
  }

  // Groundedness and correctness only mean something for a real answer to an answerable question.
  if (opts.judge && result.answer && !result.answer.refused && q.category !== "none") {
    result.judge = await judgeAnswer(opts.judge, {
      question: q.question,
      expectedAnswer: q.expected_answer,
      answer: result.answer.text,
      passages,
    }).catch((err: Error) => ({ error: err.message }));
  }
  return result;
}

export async function runEval(
  pool: Pool,
  questions: EvalQuestion[],
  opts: { provider: Provider; judge?: Provider; style?: AnswerStyle; onResult?: (r: QuestionResult, i: number) => void },
): Promise<QuestionResult[]> {
  const results: QuestionResult[] = [];
  for (const [i, q] of questions.entries()) {
    const r = await runQuestion(pool, q, opts);
    results.push(r);
    opts.onResult?.(r, i);
  }
  return results;
}
