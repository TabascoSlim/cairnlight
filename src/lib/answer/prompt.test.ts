import { describe, expect, it } from "vitest";
import { REFUSAL } from "./citations";
import { buildPrompt, type Passage } from "./prompt";

const passage = (n: number, extra: Partial<Passage> = {}): Passage => ({
  n,
  chunkId: n * 10,
  noteId: n,
  title: `Note ${n}`,
  headingPath: [`Note ${n}`, "Section"],
  startLine: 3,
  endLine: 5,
  text: `Text of passage ${n}.`,
  ...extra,
});

describe("buildPrompt", () => {
  it("puts numbered passages, with where they're from, before the question", () => {
    const { user } = buildPrompt("Who left?", [passage(1), passage(2)]);
    expect(user).toBe(
      [
        "Passages:",
        "",
        "[1] Note 1 › Section (lines 3–5)",
        "Text of passage 1.",
        "",
        "[2] Note 2 › Section (lines 3–5)",
        "Text of passage 2.",
        "",
        "Question: Who left?",
      ].join("\n"),
    );
  });

  it("adds a vault's byline and guidance, and leaves the shared rules alone", () => {
    const style = { guidance: "Name the speaker.", byline: (t: string) => (t === "Note 1" ? "Someone, May 1, 2000" : undefined) };
    const plain = buildPrompt("Who left?", [passage(1), passage(2)]);
    const styled = buildPrompt("Who left?", [passage(1), passage(2)], style);
    expect(styled.system).toBe(plain.system);
    expect(styled.user).toContain("[1] Note 1 › Section (Someone, May 1, 2000; lines 3–5)");
    expect(styled.user).toContain("[2] Note 2 › Section (lines 3–5)");
    expect(styled.user.endsWith("Name the speaker.\n\nQuestion: Who left?")).toBe(true);
  });

  it("adds the note title when the heading path doesn't start with it", () => {
    const { user } = buildPrompt("q", [passage(1, { headingPath: ["Intro"] }), passage(2, { headingPath: [] })]);
    expect(user).toContain("[1] Note 1 › Intro (lines 3–5)");
    expect(user).toContain("[2] Note 2 (lines 3–5)");
  });

  it("drops a passage's own heading line, since the label above already says it", () => {
    const { user } = buildPrompt("q", [passage(1, { text: "## Section\nBody text." })]);
    expect(user).toContain("[1] Note 1 › Section (lines 3–5)\nBody text.");
    // A heading that doesn't match the path is kept.
    expect(buildPrompt("q", [passage(1, { text: "## Other\nBody." })]).user).toContain("## Other\nBody.");
  });

  it("says when a passage was added because the top note links to it", () => {
    expect(buildPrompt("q", [passage(1, { viaLink: "Irene Adler" })]).user).toContain(
      "[1] Note 1 › Section (lines 3–5, linked from Irene Adler)",
    );
  });

  it("the system prompt requires citations and the exact refusal phrase", () => {
    const { system } = buildPrompt("q", [passage(1)]);
    expect(system).toContain(REFUSAL);
    expect(system).toMatch(/\[1\]/);
    expect(system).toMatch(/only/i);
  });

  it("keeps the system prompt identical across questions (cacheable)", () => {
    expect(buildPrompt("a", [passage(1)]).system).toBe(buildPrompt("b", [passage(2), passage(3)]).system);
  });
});
