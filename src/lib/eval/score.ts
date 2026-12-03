// Turns per-question eval results into scores. Pure functions, no I/O, so
// every number in a report can be traced to these rules and their tests.
//
// Scores (answerable = every category except "none"):
// - Retrieval hit rate: the question's main note is in the top 5 search results.
//   Measured for hybrid, keyword-only and meaning-only search.
// - Linked context: for "linked" questions, every expected note is among the
//   passages sent to the model (this is what the Obsidian-aware link step is for).
// - Citations: of the answers given (not refused, no error), how many cite only
//   passages that were sent, how many cite a passage from an expected note, and
//   how many cite nothing at all.
// - Groundedness: share of cited claims the judge model finds supported by the
//   passages they cite. "partial" counts as half.
// - Correctness: share of judged answers that match the reference answer.
//   "partial" counts as half.
// - Honest "I don't know": refusals on questions the vault can't answer.
// - False refusals: refusals on questions it can. Lower is better.
// - Conflicts: for "conflict" questions, where a current note and an outdated
//   note disagree, the answer gives the current value. Naming the outdated
//   value too is fine; giving only the outdated one is the failure to watch.
// - Speed: the typical (median) and slowest time from question to finished
//   answer, over every question that got an answer or a refusal.

export type Category = "direct" | "linked" | "exact" | "none" | "conflict";
export type ClaimVerdict = "supported" | "partial" | "unsupported";
export type AnswerVerdict = "correct" | "partial" | "wrong";
export type JudgeVerdict = { claims: ClaimVerdict[]; answer: AnswerVerdict };

export interface AnswerOutcome {
  text: string;
  cited: number[];
  invalid: number[];
  refused: boolean;
  uncited: boolean;
  /** Note titles of the valid cited passages, in citation order. */
  citedTitles: string[];
  ms: number;
}

export interface QuestionResult {
  id: string;
  category: Category;
  question: string;
  expectedNotes: string[];
  /** Note titles of the top results, per search mode. */
  retrieval: { hybrid: string[]; keyword: string[]; semantic: string[] };
  /** Note titles of the passages sent to the model, in order. */
  context: string[];
  answer?: AnswerOutcome;
  judge?: JudgeVerdict | { error: string };
  /** Set when the answer step failed. */
  error?: string;
  /** For "conflict" questions: values that only the current note gives, and the outdated note's values. */
  conflict?: { current: string[]; stale: string[] };
}

export interface Rate {
  hits: number;
  total: number;
}

export interface Summary {
  questions: number;
  errors: number;
  retrieval: {
    hybrid: Rate;
    keyword: Rate;
    semantic: Rate;
    byCategory: Record<"direct" | "linked" | "exact", Rate>;
  };
  linkedContext: Rate;
  citations: { valid: Rate; citesExpected: Rate; uncited: Rate };
  groundedness: { score: number; total: number; judged: number; failed: number } | null;
  correctness: { score: number; total: number } | null;
  refusals: { honest: Rate; false: Rate };
  /** Missing from runs saved before conflict questions existed. */
  conflicts?: { current: Rate; staleOnly: Rate };
  /** Milliseconds. Older saved runs get it from their results when loaded. */
  speed?: Speed | null;
}

export interface Speed {
  median: number;
  slowest: number;
  answers: number;
}

/** Typical and slowest answer time; null when nothing was answered. */
export function speedOf(results: QuestionResult[]): Speed | null {
  const ms = results.flatMap((r) => (r.answer ? [r.answer.ms] : [])).sort((a, b) => a - b);
  if (ms.length === 0) return null;
  const mid = ms.length >> 1;
  const median = ms.length % 2 ? ms[mid] : (ms[mid - 1] + ms[mid]) / 2;
  return { median, slowest: ms.at(-1)!, answers: ms.length };
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** "typical 14.2 s, slowest 31.6 s", with the change in the typical time when there's an earlier run. */
export function formatSpeed(now: Speed | null | undefined, before?: Speed | null): string {
  if (!now) return "–";
  let text = `typical ${secs(now.median)}, slowest ${secs(now.slowest)}`;
  if (before) {
    const d = (now.median - before.median) / 1000;
    text += ` (typical ${Math.abs(d) < 0.05 ? "±0.0" : `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)}`} s)`;
  }
  return text;
}

export const TOP_K = 5;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const includes = (list: string[], title: string) => list.some((t) => same(t, title));

/** True when the question's main note (the first expected one) is in the top k titles. */
export function hitAtK(expected: string[], titles: string[], k = TOP_K): boolean {
  return expected.length > 0 && includes(titles.slice(0, k), expected[0]);
}

/** Share of the expected notes that appear among the given titles. */
export function contextRecall(expected: string[], titles: string[]): number {
  if (expected.length === 0) return 0;
  return expected.filter((e) => includes(titles, e)).length / expected.length;
}

const rate = <T>(items: T[], hit: (item: T) => boolean): Rate => ({
  hits: items.filter(hit).length,
  total: items.length,
});

const mentions = (text: string, term: string) =>
  new RegExp(`(^|[^\\p{L}\\p{N}])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`, "iu").test(text);

export type ConflictOutcome = "current" | "stale-only" | "neither";

/** Which side of a conflict the answer took; null for other questions or when there's no answer. */
export function conflictOf(r: QuestionResult): ConflictOutcome | null {
  if (r.category !== "conflict" || !r.conflict || !r.answer) return null;
  const text = r.answer.refused ? "" : r.answer.text;
  if (r.conflict.current.some((t) => mentions(text, t))) return "current";
  if (r.conflict.stale.some((t) => mentions(text, t))) return "stale-only";
  return "neither";
}

const WEIGHT = { supported: 1, correct: 1, partial: 0.5, unsupported: 0, wrong: 0 } as const;

export function scoreRun(results: QuestionResult[]): Summary {
  const answerable = results.filter((r) => r.category !== "none");
  const unanswerable = results.filter((r) => r.category === "none");
  const inCategory = (c: Category) => answerable.filter((r) => r.category === c);
  const hybridHit = (r: QuestionResult) => hitAtK(r.expectedNotes, r.retrieval.hybrid);

  // Answers that were actually given: not refused, not failed.
  const given = results.filter((r) => r.answer && !r.answer.refused);
  const answeredOrRefused = (list: QuestionResult[]) => list.filter((r) => r.answer);

  const verdicts = results.flatMap((r) => (r.judge && "claims" in r.judge ? [r.judge] : []));
  const failed = results.filter((r) => r.judge && "error" in r.judge).length;
  const claims = verdicts.flatMap((v) => v.claims);

  return {
    questions: results.length,
    errors: results.filter((r) => r.error).length,
    retrieval: {
      hybrid: rate(answerable, hybridHit),
      keyword: rate(answerable, (r) => hitAtK(r.expectedNotes, r.retrieval.keyword)),
      semantic: rate(answerable, (r) => hitAtK(r.expectedNotes, r.retrieval.semantic)),
      byCategory: {
        direct: rate(inCategory("direct"), hybridHit),
        linked: rate(inCategory("linked"), hybridHit),
        exact: rate(inCategory("exact"), hybridHit),
      },
    },
    linkedContext: rate(inCategory("linked"), (r) => contextRecall(r.expectedNotes, r.context) === 1),
    citations: {
      valid: rate(given, (r) => r.answer!.invalid.length === 0),
      citesExpected: rate(
        given.filter((r) => r.category !== "none"),
        (r) => r.answer!.citedTitles.some((t) => includes(r.expectedNotes, t)),
      ),
      uncited: rate(given, (r) => r.answer!.uncited),
    },
    groundedness:
      verdicts.length || failed
        ? { score: claims.reduce((s, c) => s + WEIGHT[c], 0), total: claims.length, judged: verdicts.length, failed }
        : null,
    correctness: verdicts.length
      ? { score: verdicts.reduce((s, v) => s + WEIGHT[v.answer], 0), total: verdicts.length }
      : null,
    refusals: {
      honest: rate(answeredOrRefused(unanswerable), (r) => r.answer!.refused),
      false: rate(answeredOrRefused(answerable), (r) => r.answer!.refused),
    },
    conflicts: {
      current: rate(answeredOrRefused(inCategory("conflict")), (r) => conflictOf(r) === "current"),
      staleOnly: rate(answeredOrRefused(inCategory("conflict")), (r) => conflictOf(r) === "stale-only"),
    },
    speed: speedOf(results),
  };
}

// ── per question ────────────────────────────────────────────────────────────

export type Outcome = "refused-right" | "refused-wrong" | "answered" | "answered-wrong" | "error" | "no-answer";

/** What happened to one question's answer, judged by its category alone. */
export function outcomeOf(r: QuestionResult): Outcome {
  if (r.error) return "error";
  if (!r.answer) return "no-answer";
  const none = r.category === "none";
  if (r.answer.refused) return none ? "refused-right" : "refused-wrong";
  return none ? "answered-wrong" : "answered";
}

/** The judge's verdict on the whole answer, "unjudged" when it failed, null when it wasn't asked. */
export function verdictOf(r: QuestionResult): AnswerVerdict | "unjudged" | null {
  if (!r.judge) return null;
  return "claims" in r.judge ? r.judge.answer : "unjudged";
}

/** Why a question is worth a look: every score it lost. Empty when it passed everything. */
export function problemsOf(r: QuestionResult): string[] {
  const out: string[] = [];
  if (r.category !== "none" && !hitAtK(r.expectedNotes, r.retrieval.hybrid)) out.push(`main note not in top ${TOP_K}`);
  if (r.category === "linked" && contextRecall(r.expectedNotes, r.context) < 1) out.push("linked note not in context");
  const outcome = outcomeOf(r);
  if (outcome === "error") out.push("answer failed");
  if (outcome === "refused-wrong") out.push("refused an answerable question");
  if (outcome === "answered-wrong") out.push("answered a question the notes can't answer");
  const side = conflictOf(r);
  if (side === "stale-only") out.push("gave only the outdated value");
  if (side === "neither" && outcome === "answered") out.push("didn't give the current value");
  if (r.answer?.invalid.length) out.push("cited a passage that wasn't sent");
  if (outcome === "answered" && r.answer?.uncited) out.push("no citations");
  const verdict = verdictOf(r);
  if (verdict === "wrong" || verdict === "partial") out.push(`judge: ${verdict}`);
  if (verdict === "unjudged") out.push("judge failed");
  if (r.judge && "claims" in r.judge && r.judge.claims.some((c) => c !== "supported")) out.push("claim not fully supported");
  return out;
}

// ── report ──────────────────────────────────────────────────────────────────

export interface ScoreRow {
  key: string;
  label: string;
  /** Indented under the row before it in the table. */
  sub: boolean;
  /** 0–1, or null when nothing was measured. */
  value: number | null;
  detail: string;
  lowerIsBetter: boolean;
}

/** The score table, in report order. Shared by the CLI and the /evals page so they never disagree. */
export function scoreRows(s: Summary): ScoreRow[] {
  const none: Rate = { hits: 0, total: 0 };
  const r = (key: string, label: string, x: Rate, extra: Partial<ScoreRow> = {}): ScoreRow => ({
    key,
    label,
    sub: false,
    lowerIsBetter: false,
    value: x.total ? x.hits / x.total : null,
    detail: x.total ? `${x.hits}/${x.total}` : "",
    ...extra,
  });
  const g = s.groundedness;
  const c = s.correctness;
  const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
  return [
    r("retrieval", `Retrieval hit rate (top ${TOP_K})`, s.retrieval.hybrid),
    r("retrieval.keyword", "keyword search only", s.retrieval.keyword, { sub: true }),
    r("retrieval.semantic", "meaning search only", s.retrieval.semantic, { sub: true }),
    r("retrieval.direct", "direct questions", s.retrieval.byCategory.direct, { sub: true }),
    r("retrieval.linked", "linked questions", s.retrieval.byCategory.linked, { sub: true }),
    r("retrieval.exact", "exact-term questions", s.retrieval.byCategory.exact, { sub: true }),
    r("linkedContext", "Linked: both notes in context", s.linkedContext),
    r("citations.valid", "Citations point at sent passages", s.citations.valid),
    r("citations.expected", "Answers cite an expected note", s.citations.citesExpected),
    r("citations.uncited", "Uncited answers", s.citations.uncited, { lowerIsBetter: true }),
    {
      key: "groundedness",
      label: "Groundedness",
      sub: false,
      lowerIsBetter: false,
      value: g && g.total ? g.score / g.total : null,
      detail: g ? `${num(g.score)}/${g.total} claims${g.failed ? `, ${g.failed} unjudged` : ""}` : "",
    },
    {
      key: "correctness",
      label: "Answer correctness",
      sub: false,
      lowerIsBetter: false,
      value: c ? c.score / c.total : null,
      detail: c ? `${num(c.score)}/${c.total}` : "",
    },
    r("refusals.honest", 'Honest "I don\'t know"', s.refusals.honest),
    r("refusals.false", "False refusals", s.refusals.false, { lowerIsBetter: true }),
    r("conflicts.current", "Conflicts: gives the current value", s.conflicts?.current ?? none),
    r("conflicts.staleOnly", "gives only the outdated value", s.conflicts?.staleOnly ?? none, { sub: true, lowerIsBetter: true }),
  ];
}

/** Change in whole percentage points, as the table rounds them; null when either side is missing. */
export function pointsChange(now: number | null, before: number | null | undefined): number | null {
  if (now === null || before === null || before === undefined) return null;
  return Math.round(now * 100) - Math.round(before * 100);
}

/** A plain-text score table; with `previous`, each line shows the change in percentage points. */
export function formatSummary(current: Summary, previous?: Summary): string {
  const now = scoreRows(current);
  const before = previous ? scoreRows(previous) : undefined;
  const label = (row: ScoreRow) => `${row.sub ? "  " : ""}${row.label}${row.lowerIsBetter ? " (lower is better)" : ""}`;
  const width = Math.max(...now.map((r) => label(r).length)) + 2;
  const lines = now.map((row, i) => {
    const pct = row.value === null ? "–" : `${Math.round(row.value * 100)}%`;
    let line = `${label(row).padEnd(width)}${pct.padStart(5)}  ${row.detail}`;
    const d = pointsChange(row.value, before?.[i].value);
    if (d !== null) line = `${line.padEnd(width + 28)}${d === 0 ? "±0" : `${d > 0 ? "+" : "−"}${Math.abs(d)} pts`}`;
    return line.trimEnd();
  });
  lines.push("", `Speed (question to finished answer): ${formatSpeed(current.speed, previous?.speed)}`);
  const tail = current.errors ? [`\n${current.errors} question(s) failed to answer; see the run's results.`] : [];
  return [...lines, ...tail].join("\n");
}
