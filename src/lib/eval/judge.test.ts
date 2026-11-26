import { describe, expect, it } from "vitest";
import { createStubProvider } from "../answer/providers";
import { buildJudgePrompt, judgeAnswer, parseVerdict, splitClaims } from "./judge";

describe("splitClaims", () => {
  it("keeps sentences that cite passages, with their citation numbers", () => {
    const claims = splitClaims("Roylott kept a swamp adder [1]. It killed him [1][3]. That is all.");
    expect(claims).toEqual([
      { text: "Roylott kept a swamp adder [1].", cites: [1] },
      { text: "It killed him [1][3].", cites: [1, 3] },
    ]);
  });

  it("handles citations after the full stop", () => {
    expect(splitClaims("He was a colonel.[2] He fled Florida. [4]")).toEqual([
      { text: "He was a colonel.[2]", cites: [2] },
      { text: "He fled Florida. [4]", cites: [4] },
    ]);
  });

  it("returns nothing for a refusal or an uncited answer", () => {
    expect(splitClaims("I don't know based on your notes.")).toEqual([]);
  });
});

describe("buildJudgePrompt", () => {
  it("numbers the claims and shows each one with the passages it cites", () => {
    const { user } = buildJudgePrompt({
      question: "How did Roylott die?",
      expectedAnswer: "His own snake bit him.",
      answer: "The adder bit him [2].",
      claims: [{ text: "The adder bit him [2].", cites: [2] }],
      passages: new Map([[2, "Roylott is killed by his own snake."]]),
    });
    expect(user).toContain("Claim 1: The adder bit him [2].");
    expect(user).toContain("[2] Roylott is killed by his own snake.");
    expect(user).toContain("Reference answer: His own snake bit him.");
  });
});

describe("parseVerdict", () => {
  it("reads the JSON verdict, even with text around it", () => {
    const v = parseVerdict('Sure:\n{"claims":[{"claim":1,"verdict":"supported"},{"claim":2,"verdict":"Partial"}],"answer":"correct"}\nDone', 2);
    expect(v).toEqual({ claims: ["supported", "partial"], answer: "correct" });
  });

  it("puts claims in claim order", () => {
    const v = parseVerdict('{"claims":[{"claim":2,"verdict":"unsupported"},{"claim":1,"verdict":"supported"}],"answer":"wrong"}', 2);
    expect(v.claims).toEqual(["supported", "unsupported"]);
  });

  it("rejects a verdict that misses a claim or uses an unknown label", () => {
    expect(() => parseVerdict('{"claims":[{"claim":1,"verdict":"supported"}],"answer":"correct"}', 2)).toThrow(/claim 2/);
    expect(() => parseVerdict('{"claims":[{"claim":1,"verdict":"maybe"}],"answer":"correct"}', 1)).toThrow(/maybe/);
    expect(() => parseVerdict('{"claims":[],"answer":"great"}', 0)).toThrow(/great/);
    expect(() => parseVerdict("no json here", 0)).toThrow(/JSON/);
  });
});

describe("judgeAnswer", () => {
  it("asks the judge model and returns its parsed verdict", async () => {
    const provider = createStubProvider('{"claims":[{"claim":1,"verdict":"supported"}],"answer":"correct"}');
    const v = await judgeAnswer(provider, {
      question: "q",
      expectedAnswer: "a",
      answer: "A fact [1].",
      passages: new Map([[1, "A fact."]]),
    });
    expect(v).toEqual({ claims: ["supported"], answer: "correct" });
  });

  it("retries once, then reports a judge that never returns valid JSON", async () => {
    let calls = 0;
    const provider = createStubProvider(() => {
      calls++;
      return "I think it's fine.";
    });
    const v = await judgeAnswer(provider, { question: "q", expectedAnswer: "a", answer: "A fact [1].", passages: new Map([[1, "x"]]) });
    expect(calls).toBe(2);
    expect(v).toEqual({ error: expect.stringMatching(/JSON/) });
  });
});
