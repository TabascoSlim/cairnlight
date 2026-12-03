// Reads the saved eval runs in evals/runs/ for the /evals page.
//
// The page reads the files rather than the eval_runs table: the files are
// committed with the code, so the history is the same on every checkout and
// survives rebuilding the database. Run ids are file names without .json, and
// only names that are actually in the folder are ever opened.

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { QuestionSet, EvalQuestion } from "./run";
import type { RunMeta, RunReport } from "./store";
import { speedOf, type Summary } from "./score";

import { DEFAULT_VAULT, type Vault } from "../vaults";

/** Where a vault's runs and questions live, as absolute paths. */
export function evalPaths(vault: Vault): { runsDir: string; questions: string } {
  return { runsDir: path.join(process.cwd(), vault.runsDir), questions: path.join(process.cwd(), vault.questions) };
}

const RUNS_DIR = evalPaths(DEFAULT_VAULT).runsDir;
const QUESTIONS_FILE = evalPaths(DEFAULT_VAULT).questions;

export interface RunEntry {
  id: string;
  meta: RunMeta;
  summary: Summary;
}

async function runFiles(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((n) => n.endsWith(".json")).sort().reverse();
  } catch {
    return [];
  }
}

function isReport(x: unknown): x is RunReport {
  const r = x as RunReport;
  return !!r && typeof r === "object" && !!r.meta?.startedAt && !!r.summary && Array.isArray(r.results);
}

async function readReport(dir: string, name: string): Promise<RunReport | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path.join(dir, name), "utf8"));
    if (!isReport(parsed)) return null;
    // Runs saved before speed was scored: work it out from their results.
    if (parsed.summary.speed === undefined) parsed.summary.speed = speedOf(parsed.results);
    return parsed;
  } catch {
    return null;
  }
}

/** Every readable run, newest first. Files that aren't run reports are skipped. */
export async function listRuns(dir = RUNS_DIR): Promise<RunEntry[]> {
  const entries: RunEntry[] = [];
  for (const name of await runFiles(dir)) {
    const report = await readReport(dir, name);
    if (report) entries.push({ id: name.slice(0, -".json".length), meta: report.meta, summary: report.summary });
  }
  return entries.sort((a, b) => b.meta.startedAt.localeCompare(a.meta.startedAt));
}

/** One run with its per-question results, or null if no saved run has this id. */
export async function loadRun(id: string, dir = RUNS_DIR): Promise<RunReport | null> {
  const name = `${id}.json`;
  if (!(await runFiles(dir)).includes(name)) return null;
  return readReport(dir, name);
}

/** The full run before the given one, to compare against: what `npm run eval` compares with. */
export function previousFullRun(runs: RunEntry[], id: string): RunEntry | null {
  const i = runs.findIndex((r) => r.id === id);
  if (i === -1) return null;
  return runs.slice(i + 1).find((r) => !r.meta.partial) ?? null;
}

/**
 * A warning when two runs may not have used the same questions, so their
 * score changes mix system changes with question edits. Runs saved before
 * question sets were recorded count as unknown, not as the same.
 */
export function questionSetWarning(current: string | undefined, previous: string | undefined): string | null {
  if (current && previous && current === previous) return null;
  if (current && previous) return "The questions changed between these runs, so the changes mix system and question edits.";
  return "The earlier run didn't record its questions, so they may differ and the changes may mix system and question edits.";
}

/** The question set by id, for reference answers. Empty if the file is missing. */
export async function questionsById(file = QUESTIONS_FILE): Promise<Map<string, EvalQuestion>> {
  try {
    const set = JSON.parse(await readFile(file, "utf8")) as QuestionSet;
    return new Map(set.questions.map((q) => [q.id, q]));
  } catch {
    return new Map();
  }
}
