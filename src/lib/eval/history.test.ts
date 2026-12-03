import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listRuns, loadRun, previousFullRun, questionSetWarning, questionsById } from "./history";
import { scoreRun } from "./score";
import { reportFileName, type RunReport } from "./store";

const report = (startedAt: string, partial = false, version = "0.5.0"): RunReport => ({
  meta: {
    startedAt,
    finishedAt: startedAt,
    version,
    gitCommit: "abc1234",
    label: null,
    answerModel: "stub/model",
    judgeModel: null,
    questionCount: partial ? 1 : 2,
    partial,
  },
  summary: scoreRun([]),
  results: [],
});

describe("eval history", () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "cairnlight-runs-"));
    for (const r of [
      report("2026-11-25T10:00:00.000Z"),
      report("2026-11-25T11:00:00.000Z", true),
      report("2026-11-25T12:00:00.000Z", false, "0.6.0"),
    ]) {
      await writeFile(path.join(dir, reportFileName(r.meta)), JSON.stringify(r));
    }
    await writeFile(path.join(dir, "broken.json"), "{ not json");
    await writeFile(path.join(dir, "other.json"), JSON.stringify({ hello: "world" }));
    await writeFile(path.join(dir, "notes.txt"), "ignored");
    await writeFile(path.join(path.dirname(dir), "secret.json"), JSON.stringify(report("2026-01-01T00:00:00.000Z")));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(path.join(path.dirname(dir), "secret.json"), { force: true });
  });

  it("lists readable runs newest first and skips anything else", async () => {
    const runs = await listRuns(dir);
    expect(runs.map((r) => r.id)).toEqual([
      "2026-11-25T1200-v0.6.0",
      "2026-11-25T1100-v0.5.0-partial",
      "2026-11-25T1000-v0.5.0",
    ]);
  });

  it("is empty when the folder doesn't exist", async () => {
    expect(await listRuns(path.join(dir, "missing"))).toEqual([]);
  });

  it("loads a run by id and nothing outside the folder", async () => {
    expect((await loadRun("2026-11-25T1000-v0.5.0", dir))?.meta.version).toBe("0.5.0");
    expect(await loadRun("no-such-run", dir)).toBeNull();
    expect(await loadRun("../secret", dir)).toBeNull();
    expect(await loadRun("broken", dir)).toBeNull();
  });

  it("compares with the previous full run, skipping partial ones", async () => {
    const runs = await listRuns(dir);
    expect(previousFullRun(runs, "2026-11-25T1200-v0.6.0")?.id).toBe("2026-11-25T1000-v0.5.0");
    expect(previousFullRun(runs, "2026-11-25T1000-v0.5.0")).toBeNull();
    expect(previousFullRun(runs, "nope")).toBeNull();
  });

  it("reads the question set by id, and is empty without one", async () => {
    const qs = await questionsById(path.resolve("evals/questions.json"));
    expect(qs.get("D01")?.expected_answer).toBeTruthy();
    expect((await questionsById(path.join(dir, "missing.json"))).size).toBe(0);
  });
});

describe("questionSetWarning", () => {
  it("is quiet only when both runs recorded the same questions", () => {
    expect(questionSetWarning("abc123", "abc123")).toBeNull();
    expect(questionSetWarning("abc123", "def456")).toMatch(/questions changed/);
  });

  it("warns when the earlier run didn't record its questions", () => {
    expect(questionSetWarning("abc123", undefined)).toMatch(/didn't record its questions/);
  });
});
