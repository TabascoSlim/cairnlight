// Saves eval runs in two places:
// - Postgres (eval_runs, eval_results), for ad-hoc SQL across runs.
// - evals/runs/*.json, committed with the code, so the score history survives
//   rebuilding the database and anyone reading the repo can check it. The
//   /evals page reads these files (see history.ts).

import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Pool } from "pg";
import type { QuestionResult, Summary } from "./score";

export interface RunMeta {
  startedAt: string;
  finishedAt: string;
  version: string;
  gitCommit: string | null;
  label: string | null;
  answerModel: string;
  judgeModel: string | null;
  questionCount: number;
  /** True when only some questions ran (--only): never used as a baseline. */
  partial: boolean;
  /** Which vault was tested. Runs saved before vaults existed are the Sherlock Holmes vault. */
  vault?: string;
  /** First 12 hex digits of the question file's sha256: changes whenever a question is edited. */
  questionSet?: string;
}

export interface RunReport {
  meta: RunMeta;
  summary: Summary;
  results: QuestionResult[];
}

export async function saveRunToDb(pool: Pool, report: RunReport): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { meta } = report;
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO eval_runs (started_at, finished_at, version, git_commit, label, answer_model, judge_model,
                              question_count, summary)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [
        meta.startedAt, meta.finishedAt, meta.version, meta.gitCommit, meta.label,
        meta.answerModel, meta.judgeModel, meta.questionCount, JSON.stringify(report.summary),
      ],
    );
    const runId = rows[0].id;
    for (const r of report.results) {
      await client.query("INSERT INTO eval_results (run_id, question_id, result) VALUES ($1, $2, $3)", [
        runId, r.id, JSON.stringify(r),
      ]);
    }
    await client.query("COMMIT");
    return runId;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/** File name like 2026-11-25T1840-v0.5.0.json: sorts by time, says what it measured. */
export function reportFileName(meta: RunMeta): string {
  const stamp = meta.startedAt.slice(0, 16).replace(/:/g, "");
  return `${stamp}-v${meta.version}${meta.partial ? "-partial" : ""}.json`;
}

export async function saveRunToFile(dir: string, report: RunReport): Promise<string> {
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, reportFileName(report.meta));
  await writeFile(file, JSON.stringify(report, null, 2) + "\n");
  return file;
}

/** The most recent complete run on file, to compare against. */
export async function latestFullRun(dir: string): Promise<RunReport | null> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((n) => n.endsWith(".json")).sort().reverse();
  } catch {
    return null;
  }
  for (const name of names) {
    const report = JSON.parse(await readFile(path.join(dir, name), "utf8")) as RunReport;
    if (!report.meta.partial) return report;
  }
  return null;
}
