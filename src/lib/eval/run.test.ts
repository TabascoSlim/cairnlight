// Integration test: the eval runner on a throwaway database, with stub models
// for both the answer and the judge. Skipped if Postgres isn't running.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, postgresIsUp } from "@/test/db";
import { REFUSAL } from "../answer/citations";
import { createStubProvider } from "../answer/providers";
import { ingestVault } from "../vault/ingest";
import { runEval, type EvalQuestion } from "./run";
import { scoreRun } from "./score";
import { latestFullRun, saveRunToDb, saveRunToFile, type RunReport } from "./store";

const up = await postgresIsUp();

const NOTES: Record<string, string> = {
  "The Speckled Band.md": "# The Speckled Band\n\nRoylott trained a swamp adder. He is killed by his own snake. See [[Stoke Moran]].",
  "Stoke Moran.md": "# Stoke Moran\n\nA crumbling grey manor in Surrey with a cheetah and a baboon in the grounds.",
  "Five Orange Pips.md": "# Five Orange Pips\n\nHolmes posts five orange pips to Captain Calhoun.",
};

const QUESTIONS: EvalQuestion[] = [
  {
    id: "D01",
    category: "direct",
    question: "How was Roylott killed?",
    expected_notes: ["The Speckled Band"],
    expected_answer: "His own snake killed him.",
  },
  {
    id: "N01",
    category: "none",
    question: "What was the name of Holmes's landlady?",
    expected_notes: [],
    expected_answer: REFUSAL,
  },
];

describe.skipIf(!up)("runEval (Postgres + stub models)", { timeout: 120_000 }, () => {
  let db: Awaited<ReturnType<typeof createTestDatabase>>;
  let root: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    root = await mkdtemp(path.join(tmpdir(), "cairnlight-eval-"));
    for (const [name, text] of Object.entries(NOTES)) await writeFile(path.join(root, name), text);
    await ingestVault(db.pool, root);
  });

  afterAll(async () => {
    await db?.drop();
    if (root) await rm(root, { recursive: true, force: true });
  });

  const provider = createStubProvider((req) =>
    req.user.includes("landlady") ? REFUSAL : "Roylott was killed by his own snake [1]. It was a swamp adder [9].",
  );
  const judge = createStubProvider('{"claims":[{"claim":1,"verdict":"supported"}],"answer":"correct"}');

  it("records retrieval, context, the checked answer and the judge's verdict", async () => {
    const [d01, n01] = await runEval(db.pool, QUESTIONS, { provider, judge });

    expect(d01.retrieval.hybrid[0]).toBe("The Speckled Band");
    expect(d01.retrieval.keyword).toContain("The Speckled Band");
    expect(d01.retrieval.semantic).toContain("The Speckled Band");
    expect(d01.context).toContain("The Speckled Band");
    expect(d01.answer).toMatchObject({ cited: [1], invalid: [9], refused: false, citedTitles: ["The Speckled Band"] });
    expect(d01.judge).toEqual({ claims: ["supported"], answer: "correct" });

    expect(n01.answer?.refused).toBe(true);
    expect(n01.judge).toBeUndefined();

    const s = scoreRun([d01, n01]);
    expect(s.retrieval.hybrid).toEqual({ hits: 1, total: 1 });
    expect(s.citations.valid).toEqual({ hits: 0, total: 1 });
    expect(s.refusals.honest).toEqual({ hits: 1, total: 1 });
  });

  it("passes the vault's answer style to the model", async () => {
    let user = "";
    const spy = createStubProvider((req) => {
      user = req.user;
      return "An answer [1].";
    });
    await runEval(db.pool, [QUESTIONS[0]], { provider: spy, style: { guidance: "Name the speaker." } });
    expect(user).toMatch(/Name the speaker\.\n\nQuestion: /);
  });

  it("records a failed answer as an error instead of stopping the run", async () => {
    const broken = { name: "stub" as const, model: "broken", stream: () => { throw new Error("boom"); } };
    const [r] = await runEval(db.pool, [QUESTIONS[0]], { provider: broken });
    expect(r.answer).toBeUndefined();
    expect(r.error).toMatch(/model call failed/);
  });

  it("saves runs to the database and to files, and compares against the latest full run", async () => {
    const results = await runEval(db.pool, QUESTIONS, { provider });
    const meta = (partial: boolean, startedAt: string): RunReport["meta"] => ({
      startedAt, finishedAt: startedAt, version: "0.5.0", gitCommit: "abc1234", label: null,
      answerModel: "stub/stub", judgeModel: null, questionCount: results.length, partial,
    });
    const full: RunReport = { meta: meta(false, "2026-11-25T10:00:00.000Z"), summary: scoreRun(results), results };
    const partial: RunReport = { ...full, meta: meta(true, "2026-11-25T11:00:00.000Z") };

    const id = await saveRunToDb(db.pool, full);
    const { rows } = await db.pool.query("SELECT count(*)::int AS n FROM eval_results WHERE run_id = $1", [id]);
    expect(rows[0].n).toBe(2);

    const dir = path.join(root, "runs");
    expect(await latestFullRun(dir)).toBeNull();
    await saveRunToFile(dir, full);
    await saveRunToFile(dir, partial);
    expect((await latestFullRun(dir))?.meta.startedAt).toBe("2026-11-25T10:00:00.000Z");
  });
});
