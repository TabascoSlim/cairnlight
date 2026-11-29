// Runs the eval suite: every question in evals/questions.json through search,
// the answer pipeline and the judge, then prints and saves the scores.
//
//   npm run eval                      all questions, answer model + judge
//   npm run eval -- --no-judge        skip groundedness and correctness (faster)
//   npm run eval -- --only=D01,L03    some questions (saved as a partial run)
//   npm run eval -- --label="group results by note"
//
// The answer model is chosen as in the app (LLM_PROVIDER, OLLAMA_MODEL, ...).
// The judge defaults to the same model; override with JUDGE_PROVIDER and JUDGE_MODEL.
import { execSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { selectProvider, type Provider } from "../src/lib/answer/providers";
import { pool } from "../src/lib/db";
import { loadQuestions, runEval } from "../src/lib/eval/run";
import {
  formatSummary,
  hitAtK,
  outcomeOf,
  scoreRun,
  verdictOf,
  type Outcome,
  type QuestionResult,
} from "../src/lib/eval/score";
import { latestFullRun, saveRunToDb, saveRunToFile, type RunReport } from "../src/lib/eval/store";

const RUNS_DIR = path.resolve("evals/runs");
const args = process.argv.slice(2);
const flag = (name: string) => args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
const value = (name: string) => flag(name)?.split("=").slice(1).join("=") || null;

function selectJudge(env = process.env): Provider {
  if (!env.JUDGE_PROVIDER && !env.JUDGE_MODEL) return selectProvider(env);
  const choice = env.JUDGE_PROVIDER || env.LLM_PROVIDER;
  return selectProvider({
    ...env,
    LLM_PROVIDER: choice,
    OLLAMA_MODEL: env.JUDGE_MODEL || env.OLLAMA_MODEL,
    CLAUDE_MODEL: env.JUDGE_MODEL || env.CLAUDE_MODEL,
  });
}

function gitCommit(): string | null {
  try {
    const sha = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    const dirty = execSync("git status --porcelain -- src scripts db", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
    return dirty ? `${sha}-dirty` : sha;
  } catch {
    return null;
  }
}

const OUTCOME_TEXT: Record<Outcome, string> = {
  "refused-right": "refused (right)",
  "refused-wrong": "refused (WRONG)",
  answered: "answered",
  "answered-wrong": "answered (WRONG)",
  error: "error",
  "no-answer": "no answer",
};

function progressLine(r: QuestionResult, i: number, total: number): string {
  const n = String(i + 1).padStart(String(total).length);
  const hit = r.category === "none" ? "    " : hitAtK(r.expectedNotes, r.retrieval.hybrid) ? "hit " : "MISS";
  const kind = outcomeOf(r);
  let outcome = kind === "error" ? `error: ${r.error}` : OUTCOME_TEXT[kind];
  if (r.answer && !r.answer.refused) {
    outcome += ` ${r.answer.cited.length ? `[${r.answer.cited.join("][")}]` : "no citations"}`;
    const verdict = verdictOf(r);
    if (verdict) outcome += verdict === "unjudged" ? ", judge failed" : `, judge: ${verdict}`;
  }
  const secs = r.answer ? ` ${(r.answer.ms / 1000).toFixed(1)}s` : "";
  return `${n}/${total} ${r.id.padEnd(4)} ${hit} ${outcome}${secs}`;
}

async function main() {
  const set = await loadQuestions(path.resolve("evals/questions.json"));
  const only = value("only")?.split(",").map((s) => s.trim().toUpperCase());
  const questions = only ? set.questions.filter((q) => only.includes(q.id)) : set.questions;
  if (questions.length === 0) throw new Error(`No questions match --only=${value("only")}`);

  const { rows } = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM notes");
  if (rows[0].n === 0) throw new Error("The database has no notes. Run `npm run ingest` first.");

  const provider = selectProvider();
  const judge = flag("no-judge") ? undefined : selectJudge();
  const pkg = JSON.parse(await readFile("package.json", "utf8")) as { version: string };
  const startedAt = new Date().toISOString();
  // Read at the start: the code under test is loaded now, whatever changes during the run.
  const commit = gitCommit();

  console.log(`Cairnlight v${pkg.version} · ${questions.length} questions · answers: ${provider.name}/${provider.model}` +
    ` · judge: ${judge ? `${judge.name}/${judge.model}` : "off"}`);
  if (set.status) console.log(`Question set: ${set.status}`);

  const results = await runEval(pool, questions, {
    provider,
    judge,
    onResult: (r, i) => console.log(progressLine(r, i, questions.length)),
  });

  const summary = scoreRun(results);
  const report: RunReport = {
    meta: {
      startedAt,
      finishedAt: new Date().toISOString(),
      version: pkg.version,
      gitCommit: commit,
      label: value("label"),
      answerModel: `${provider.name}/${provider.model}`,
      judgeModel: judge ? `${judge.name}/${judge.model}` : null,
      questionCount: questions.length,
      partial: questions.length !== set.questions.length,
    },
    summary,
    results,
  };

  const previous = report.meta.partial ? null : await latestFullRun(RUNS_DIR);
  console.log("");
  console.log(formatSummary(summary, previous?.summary));
  if (previous) console.log(`\nChanges are against the run of ${previous.meta.startedAt.slice(0, 16)} (v${previous.meta.version}).`);

  const id = await saveRunToDb(pool, report);
  const file = await saveRunToFile(RUNS_DIR, report);
  console.log(`Saved as run ${id} and ${path.relative(process.cwd(), file)}`);
}

main()
  .catch((err) => {
    // A refused connection arrives as an AggregateError with an empty message.
    const refused = err?.code === "ECONNREFUSED" || err?.errors?.some((e: { code?: string }) => e.code === "ECONNREFUSED");
    if (refused) console.error("Can't reach Postgres. Start it with `npm run db:up`, then run the eval again.");
    else console.error(err instanceof Error ? err.message || String(err) : err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
