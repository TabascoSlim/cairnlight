import { describe, expect, it } from "vitest";
import {
  conflictOf,
  contextRecall,
  formatSpeed,
  formatSummary,
  hitAtK,
  outcomeOf,
  pointsChange,
  problemsOf,
  scoreRows,
  scoreRun,
  speedOf,
  verdictOf,
  type QuestionResult,
} from "./score";

describe("hitAtK", () => {
  it("is true when the first expected note is in the top k titles, ignoring case", () => {
    expect(hitAtK(["Irene Adler"], ["A", "irene adler", "B"], 5)).toBe(true);
  });

  it("only looks at the first k titles", () => {
    expect(hitAtK(["X"], ["A", "B", "C", "D", "E", "X"], 5)).toBe(false);
    expect(hitAtK(["X"], ["A", "B", "C", "D", "E", "X"], 6)).toBe(true);
  });

  it("checks the first expected note only (the one the question is about)", () => {
    expect(hitAtK(["Story", "Linked note"], ["Linked note"], 5)).toBe(false);
  });

  it("is false when nothing is expected", () => {
    expect(hitAtK([], ["A"], 5)).toBe(false);
  });
});

describe("contextRecall", () => {
  it("is the share of expected notes present in the passages sent", () => {
    expect(contextRecall(["A", "B"], ["A", "C"])).toBe(0.5);
    expect(contextRecall(["A", "B"], ["b", "x", "A"])).toBe(1);
    expect(contextRecall([], ["A"])).toBe(0);
  });
});

const base = (over: Partial<QuestionResult>): QuestionResult => ({
  id: "D01",
  category: "direct",
  question: "q",
  expectedNotes: ["A"],
  retrieval: { hybrid: ["A"], keyword: ["A"], semantic: ["B"] },
  context: ["A"],
  answer: { text: "x [1]", cited: [1], invalid: [], refused: false, uncited: false, citedTitles: ["A"], ms: 10 },
  ...over,
});

describe("scoreRun", () => {
  it("scores retrieval per search mode over answerable questions only", () => {
    const s = scoreRun([
      base({ id: "D01" }),
      base({ id: "D02", retrieval: { hybrid: ["Z"], keyword: ["A"], semantic: ["Z"] } }),
      base({ id: "N01", category: "none", expectedNotes: [], retrieval: { hybrid: [], keyword: [], semantic: [] } }),
    ]);
    expect(s.retrieval.hybrid).toEqual({ hits: 1, total: 2 });
    expect(s.retrieval.keyword).toEqual({ hits: 2, total: 2 });
    expect(s.retrieval.semantic).toEqual({ hits: 0, total: 2 });
    expect(s.retrieval.byCategory.direct).toEqual({ hits: 1, total: 2 });
  });

  it("counts linked questions whose context holds every expected note", () => {
    const s = scoreRun([
      base({ id: "L01", category: "linked", expectedNotes: ["A", "B"], context: ["A", "B"] }),
      base({ id: "L02", category: "linked", expectedNotes: ["A", "B"], context: ["A"] }),
    ]);
    expect(s.linkedContext).toEqual({ hits: 1, total: 2 });
  });

  it("scores citations on answers only: valid numbers, and citing an expected note", () => {
    const s = scoreRun([
      base({ id: "D01" }),
      base({
        id: "D02",
        answer: { text: "y", cited: [], invalid: [9], refused: false, uncited: true, citedTitles: [], ms: 1 },
      }),
      base({ id: "D03", answer: { text: "z [1]", cited: [1], invalid: [], refused: false, uncited: false, citedTitles: ["Q"], ms: 1 } }),
      base({ id: "D04", answer: { text: "I don't know based on your notes.", cited: [], invalid: [], refused: true, uncited: false, citedTitles: [], ms: 1 } }),
    ]);
    expect(s.citations.valid).toEqual({ hits: 2, total: 3 });
    expect(s.citations.citesExpected).toEqual({ hits: 1, total: 3 });
    expect(s.citations.uncited).toEqual({ hits: 1, total: 3 });
  });

  it("separates honest refusals from false ones", () => {
    const refusal = { text: "I don't know based on your notes.", cited: [], invalid: [], refused: true, uncited: false, citedTitles: [], ms: 1 };
    const s = scoreRun([
      base({ id: "N01", category: "none", expectedNotes: [], answer: refusal }),
      base({ id: "N02", category: "none", expectedNotes: [] }),
      base({ id: "D01", answer: refusal }),
      base({ id: "D02" }),
    ]);
    expect(s.refusals.honest).toEqual({ hits: 1, total: 2 });
    expect(s.refusals.false).toEqual({ hits: 1, total: 2 });
  });

  it("weights partial verdicts as half for groundedness and correctness", () => {
    const s = scoreRun([
      base({ id: "D01", judge: { claims: ["supported", "partial"], answer: "correct" } }),
      base({ id: "D02", judge: { claims: ["unsupported"], answer: "partial" } }),
      base({ id: "D03", judge: { error: "could not parse" } }),
      base({ id: "D04" }),
    ]);
    expect(s.groundedness).toEqual({ score: 1.5, total: 3, judged: 2, failed: 1 });
    expect(s.correctness).toEqual({ score: 1.5, total: 2 });
  });

  it("counts questions whose answer failed, and leaves them out of answer scores", () => {
    const s = scoreRun([base({ id: "D01", answer: undefined, error: "Ollama isn't running" }), base({ id: "D02" })]);
    expect(s.errors).toBe(1);
    expect(s.citations.valid.total).toBe(1);
  });
});

describe("formatSummary", () => {
  const results = [base({ id: "D01", judge: { claims: ["supported"], answer: "correct" } })];

  it("prints each score as a percentage with its counts", () => {
    const out = formatSummary(scoreRun(results));
    expect(out).toMatch(/Retrieval hit rate \(top 5\)\s+100%\s+1\/1/);
    expect(out).toMatch(/Groundedness\s+100%/);
  });

  it("shows the change from a previous run in percentage points", () => {
    const worse = scoreRun([base({ id: "D01", retrieval: { hybrid: ["Z"], keyword: [], semantic: [] } })]);
    const out = formatSummary(scoreRun(results), worse);
    expect(out).toMatch(/Retrieval hit rate \(top 5\)\s+100%\s+1\/1\s+\+100 pts/);
  });

  it("marks scores that weren't measured", () => {
    const out = formatSummary(scoreRun([base({ id: "D01", answer: undefined })]));
    expect(out).toMatch(/Groundedness\s+–/);
  });
});

describe("outcomeOf and verdictOf", () => {
  const refused = { text: "I don't know based on your notes.", cited: [], invalid: [], refused: true, uncited: true, citedTitles: [], ms: 5 };

  it("judges refusals and answers by category", () => {
    expect(outcomeOf(base({}))).toBe("answered");
    expect(outcomeOf(base({ answer: refused }))).toBe("refused-wrong");
    expect(outcomeOf(base({ category: "none", expectedNotes: [], answer: refused }))).toBe("refused-right");
    expect(outcomeOf(base({ category: "none", expectedNotes: [] }))).toBe("answered-wrong");
    expect(outcomeOf(base({ answer: undefined, error: "boom" }))).toBe("error");
    expect(outcomeOf(base({ answer: undefined }))).toBe("no-answer");
  });

  it("reads the judge's answer verdict, or says it failed", () => {
    expect(verdictOf(base({}))).toBeNull();
    expect(verdictOf(base({ judge: { claims: ["supported"], answer: "partial" } }))).toBe("partial");
    expect(verdictOf(base({ judge: { error: "bad json" } }))).toBe("unjudged");
  });
});

describe("problemsOf", () => {
  it("is empty for a question that passed everything", () => {
    expect(problemsOf(base({ judge: { claims: ["supported"], answer: "correct" } }))).toEqual([]);
    const right = { text: "I don't know based on your notes.", cited: [], invalid: [], refused: true, uncited: true, citedTitles: [], ms: 5 };
    expect(problemsOf(base({ category: "none", expectedNotes: [], retrieval: { hybrid: [], keyword: [], semantic: [] }, answer: right }))).toEqual([]);
  });

  it("lists every score the question lost", () => {
    const r = base({
      category: "linked",
      expectedNotes: ["A", "B"],
      retrieval: { hybrid: ["X"], keyword: [], semantic: [] },
      context: ["A"],
      answer: { text: "x [1][9]", cited: [1], invalid: [9], refused: false, uncited: false, citedTitles: ["A"], ms: 1 },
      judge: { claims: ["partial"], answer: "wrong" },
    });
    expect(problemsOf(r)).toEqual([
      "main note not in top 5",
      "linked note not in context",
      "cited a passage that wasn't sent",
      "judge: wrong",
      "claim not fully supported",
    ]);
  });
});

describe("conflict questions", () => {
  const conflict = (text: string, refused = false) =>
    base({
      id: "C01",
      category: "conflict",
      expectedNotes: ["Current", "Old"],
      conflict: { current: ["72"], stale: ["96"] },
      answer: { text, cited: [1], invalid: [], refused, uncited: false, citedTitles: ["Current"], ms: 10 },
    });

  it("passes when the current value is given, even next to the old one", () => {
    expect(conflictOf(conflict("72 hours [1]."))).toBe("current");
    expect(conflictOf(conflict("72 hours [1]; an older FAQ says 96 hours [2]."))).toBe("current");
    expect(conflictOf(conflict("A 72-hour test [1]."))).toBe("current");
  });

  it("flags answers that give only the outdated value, or neither", () => {
    expect(conflictOf(conflict("96 hours [2]."))).toBe("stale-only");
    expect(conflictOf(conflict("Three days [1]."))).toBe("neither");
    expect(conflictOf(conflict("I don't know based on your notes.", true))).toBe("neither");
  });

  it("matches whole numbers only", () => {
    expect(conflictOf(conflict("1,072 hours or 172 hours [1]."))).toBe("neither");
    expect(conflictOf(conflict("pH 7.2 [1]."))).toBe("neither");
  });

  it("is null for other categories", () => {
    expect(conflictOf(base({}))).toBeNull();
  });

  it("scores the share of conflict answers that give the current value", () => {
    const s = scoreRun([conflict("72 hours [1]."), conflict("96 hours [2]."), base({})]);
    expect(s.conflicts).toEqual({ current: { hits: 1, total: 2 }, staleOnly: { hits: 1, total: 2 } });
    expect(problemsOf(conflict("96 hours [2]."))).toContain("gave only the outdated value");
    expect(problemsOf(conflict("Three days [1]."))).toContain("didn't give the current value");
  });

  it("shows no conflict score for runs saved before conflicts existed", () => {
    const old = { ...scoreRun([base({})]), conflicts: undefined };
    expect(scoreRows(old).find((r) => r.key === "conflicts.current")?.value).toBeNull();
  });
});

describe("scoreRows and pointsChange", () => {
  it("gives every row a unique key and marks the lower-is-better rows", () => {
    const rows = scoreRows(scoreRun([base({})]));
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
    expect(rows.filter((r) => r.lowerIsBetter).map((r) => r.key)).toEqual(["citations.uncited", "refusals.false", "conflicts.staleOnly"]);
  });

  it("compares rounded percentages, like the table shows them", () => {
    expect(pointsChange(30 / 33, 29 / 33)).toBe(3);
    expect(pointsChange(0.5, 0.5)).toBe(0);
    expect(pointsChange(0.5, null)).toBeNull();
    expect(pointsChange(null, 0.5)).toBeNull();
  });
});

describe("speed", () => {
  const timed = (id: string, ms?: number) =>
    base({ id, answer: ms === undefined ? undefined : { text: "x [1]", cited: [1], invalid: [], refused: false, uncited: false, citedTitles: ["A"], ms } });

  it("takes the median and the slowest answer, skipping questions with no answer", () => {
    expect(speedOf([timed("a", 3000), timed("b", 1000), timed("c", 9000), timed("d")])).toEqual({
      median: 3000,
      slowest: 9000,
      answers: 3,
    });
    expect(speedOf([timed("a", 1000), timed("b", 2000)])?.median).toBe(1500);
    expect(speedOf([timed("a")])).toBeNull();
  });

  it("is part of the run summary and the printed table", () => {
    const s = scoreRun([timed("a", 12_000), timed("b", 14_000)]);
    expect(s.speed).toEqual({ median: 13_000, slowest: 14_000, answers: 2 });
    expect(formatSummary(s)).toContain("Speed (question to finished answer): typical 13.0 s, slowest 14.0 s");
  });

  it("shows the change in typical time against an earlier run", () => {
    const now = { median: 12_000, slowest: 20_000, answers: 9 };
    expect(formatSpeed(now, { median: 14_100, slowest: 30_000, answers: 9 })).toBe("typical 12.0 s, slowest 20.0 s (typical −2.1 s)");
    expect(formatSpeed(now, now)).toContain("(typical ±0.0 s)");
    expect(formatSpeed(null)).toBe("–");
  });
});
