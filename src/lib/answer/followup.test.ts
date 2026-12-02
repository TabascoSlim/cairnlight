import { describe, expect, it } from "vitest";
import {
  MAX_HISTORY_ANSWER_CHARS,
  buildRewritePrompt,
  parseHistory,
  parseRewrite,
  rewriteQuestion,
  type Turn,
} from "./followup";
import { MAX_QUESTION_CHARS } from "./limits";
import { ProviderError, createStubProvider, type Provider } from "./providers";

const turn: Turn = { question: "What's the sample ID format?", answer: "The format is CB-YYYY-NNNN [1]." };

describe("rewriteQuestion", () => {
  it("doesn't call the model when there's no history", async () => {
    let calls = 0;
    const stub = createStubProvider(() => {
      calls++;
      return "x";
    });
    expect(await rewriteQuestion(stub, [], "How long is a salt fog test?")).toBe("How long is a salt fog test?");
    expect(calls).toBe(0);
  });

  it("uses the model's standalone question for a follow-up", async () => {
    const stub = createStubProvider("Is the sample ID format YYYY-CB-NNNNN instead of CB-YYYY-NNNN?");
    expect(await rewriteQuestion(stub, [turn], "Is it not YYYY-CB-NNNNN?")).toBe(
      "Is the sample ID format YYYY-CB-NNNNN instead of CB-YYYY-NNNN?",
    );
  });

  it("falls back to the question as asked when the model fails", async () => {
    const failing: Provider = {
      name: "stub",
      model: "stub",
      async *stream() {
        throw new ProviderError("Ollama isn't running");
      },
    };
    expect(await rewriteQuestion(failing, [turn], "you are wrong")).toBe("you are wrong");
  });

  it("passes aborts through instead of hiding them", async () => {
    const aborted: Provider = {
      name: "stub",
      model: "stub",
      async *stream() {
        throw Object.assign(new Error("aborted"), { name: "AbortError" });
      },
    };
    await expect(rewriteQuestion(aborted, [turn], "and the control?")).rejects.toThrow("aborted");
  });
});

describe("parseRewrite", () => {
  it("keeps the first line and drops labels and quotes", () => {
    expect(parseRewrite('Standalone question: "What letter does the control get?"\nBecause...', "q")).toBe(
      "What letter does the control get?",
    );
  });

  it("returns the original for an empty or overlong reply", () => {
    expect(parseRewrite("  \n", "and the control?")).toBe("and the control?");
    expect(parseRewrite("x".repeat(MAX_QUESTION_CHARS + 1), "and the control?")).toBe("and the control?");
  });
});

describe("buildRewritePrompt", () => {
  it("shows the conversation without old citation numbers, then the follow-up", () => {
    const { user } = buildRewritePrompt([turn], "Is it not YYYY-CB-NNNNN?");
    expect(user).toBe(
      [
        "Conversation:",
        "User: What's the sample ID format?",
        "Assistant: The format is CB-YYYY-NNNN.",
        "",
        "Follow-up: Is it not YYYY-CB-NNNNN?",
        "",
        "Standalone question:",
      ].join("\n"),
    );
  });

  it("keeps only the last two turns", () => {
    const turns = ["one", "two", "three"].map((q) => ({ question: q, answer: "a" }));
    const { user } = buildRewritePrompt(turns, "and?");
    expect(user).not.toContain("User: one");
    expect(user).toContain("User: two");
    expect(user).toContain("User: three");
  });
});

describe("parseHistory", () => {
  it("accepts a missing history as none", () => {
    expect(parseHistory(undefined)).toEqual([]);
  });

  it("rejects anything but a list of question/answer strings", () => {
    expect(parseHistory("hi")).toBeNull();
    expect(parseHistory([{ question: "q" }])).toBeNull();
    expect(parseHistory([null])).toBeNull();
    expect(parseHistory([{ question: 1, answer: "a" }])).toBeNull();
  });

  it("keeps the last two turns and cuts long text", () => {
    const long = { question: "q".repeat(2000), answer: "a".repeat(5000) };
    const parsed = parseHistory([turn, turn, long])!;
    expect(parsed).toHaveLength(2);
    expect(parsed[1].question).toHaveLength(MAX_QUESTION_CHARS);
    expect(parsed[1].answer).toHaveLength(MAX_HISTORY_ANSWER_CHARS);
  });
});
