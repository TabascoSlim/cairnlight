import { describe, expect, it } from "vitest";
import { REFUSAL, checkCitations, isRefusal, plainWikilinks, refusesInOwnWords, splitCitations } from "./citations";

describe("checkCitations", () => {
  it("keeps valid citations and lists them in order of first use", () => {
    const r = checkCitations("Holmes lost [2]. Irene left [1] with Norton [2].", 3);
    expect(r).toEqual({
      text: "Holmes lost [2]. Irene left [1] with Norton [2].",
      cited: [2, 1],
      invalid: [],
      refused: false,
      uncited: false,
    });
  });

  it("strips citations to passages that weren't sent, and reports them", () => {
    const r = checkCitations("Roylott died [1]. He had a cheetah [7].", 3);
    expect(r.text).toBe("Roylott died [1]. He had a cheetah.");
    expect(r.cited).toEqual([1]);
    expect(r.invalid).toEqual([7]);
  });

  it("treats [0] and negative-looking numbers as invalid", () => {
    expect(checkCitations("A [0].", 2)).toMatchObject({ text: "A.", invalid: [0] });
  });

  it("splits grouped citations, keeping the valid ones", () => {
    expect(checkCitations("Both [1, 2] and [2,9].", 3)).toMatchObject({
      text: "Both [1][2] and [2].",
      cited: [1, 2],
      invalid: [9],
    });
  });

  it("expands ranges", () => {
    expect(checkCitations("All of it [1-3].", 3).text).toBe("All of it [1][2][3].");
    expect(checkCitations("Dash [2–3].", 3).text).toBe("Dash [2][3].");
    expect(checkCitations("Too far [2-5].", 3)).toMatchObject({ text: "Too far [2][3].", invalid: [4, 5] });
  });

  it("caps absurd ranges instead of expanding them", () => {
    expect(checkCitations("Huge [1-100000].", 2)).toMatchObject({ text: "Huge [1][2]." });
  });

  it("handles adjacent citations", () => {
    expect(checkCitations("Yes [1][3][2].", 3)).toMatchObject({ text: "Yes [1][3][2].", cited: [1, 3, 2] });
  });

  it("leaves wikilinks, Markdown links and footnotes alone", () => {
    const text = "See [[Irene Adler]] and [the book](https://x.org/1) and note[^1].";
    expect(checkCitations(text, 1)).toMatchObject({ text, cited: [], invalid: [] });
  });

  it("leaves bracketed words alone", () => {
    expect(checkCitations("He said [sic] it.", 1).text).toBe("He said [sic] it.");
  });

  it("flags an answer with no valid citations as uncited", () => {
    expect(checkCitations("Holmes is a detective.", 3).uncited).toBe(true);
    expect(checkCitations("Holmes is a detective [5].", 3).uncited).toBe(true);
  });

  it("recognises the refusal and doesn't call it uncited", () => {
    const r = checkCitations(REFUSAL, 3);
    expect(r).toMatchObject({ refused: true, uncited: false });
  });

  it("tidies spacing left behind by a stripped citation", () => {
    expect(checkCitations("One [9] two.", 1).text).toBe("One two.");
    expect(checkCitations("End [9]\nNext line.", 1).text).toBe("End\nNext line.");
  });
});

describe("isRefusal", () => {
  it("matches the exact phrase, case and apostrophe insensitive", () => {
    expect(isRefusal(REFUSAL)).toBe(true);
    expect(isRefusal("i don’t know based on your notes")).toBe(true);
    expect(isRefusal("  I don't know based on your notes. The vault says nothing about trains.")).toBe(true);
  });

  it("doesn't match ordinary answers that happen to say 'I don't know'", () => {
    expect(isRefusal("Watson says 'I don't know' [1].")).toBe(false);
  });
});

describe("splitCitations", () => {
  it("splits text into text and citation parts for rendering", () => {
    expect(splitCitations("Roylott [1] and Julia [2].")).toEqual([
      { type: "text", text: "Roylott " },
      { type: "cite", n: 1 },
      { type: "text", text: " and Julia " },
      { type: "cite", n: 2 },
      { type: "text", text: "." },
    ]);
  });

  it("returns a single text part when there are no citations", () => {
    expect(splitCitations("Nothing here.")).toEqual([{ type: "text", text: "Nothing here." }]);
  });

  it("doesn't split inside wikilinks", () => {
    expect(splitCitations("[[A]] [1]")).toEqual([
      { type: "text", text: "[[A]] " },
      { type: "cite", n: 1 },
    ]);
  });
});

describe("plainWikilinks", () => {
  it("shows links the way Obsidian displays them", () => {
    expect(plainWikilinks("the lab ID from [[Sample Receiving]]: CB-2026")).toBe("the lab ID from Sample Receiving: CB-2026");
    expect(plainWikilinks("see [[Customer FAQ (2023 edition)|the old FAQ]].")).toBe("see the old FAQ.");
    expect(plainWikilinks("[[Salt Fog Exposure#Duration]]")).toBe("Salt Fog Exposure > Duration");
    expect(plainWikilinks("![[whiteboard.png]]")).toBe("whiteboard.png");
  });

  it("leaves citations and other brackets alone", () => {
    expect(plainWikilinks("72 hours [1][3], pH [6.5]")).toBe("72 hours [1][3], pH [6.5]");
    expect(plainWikilinks("an unclosed [[link")).toBe("an unclosed [[link");
  });
});

describe("refusals in the model's own words", () => {
  it("counts a short, uncited 'I don't know' in other wording as a refusal", () => {
    // N05 in the v0.5.0 eval: honest, but not the exact phrase.
    const n05 = checkCitations("Isa Whitney's wife is not mentioned in the passages. I don't know.", 8);
    expect(n05).toMatchObject({ refused: true, uncited: false });
    for (const text of [
      "The passages do not mention the lab director's name.",
      "There is no information about accreditation in the notes.",
      "I cannot answer that from the provided passages.",
      "I do not know.",
    ]) {
      expect(refusesInOwnWords(text), text).toBe(true);
    }
  });

  it("keeps an answer that cites a passage, even with an 'I don't know' in it", () => {
    const partial = checkCitations("The King was engaged to a Scandinavian princess [2]. Her name is not given.", 8);
    expect(partial).toMatchObject({ refused: false, cited: [2] });
  });

  it("keeps long uncited text as an uncited answer, not a refusal", () => {
    const long =
      "Professor Moriarty is a criminal mastermind and Holmes's greatest enemy, a mathematics professor who runs a vast network of crime across London. " +
      "He appears in The Final Problem, where he and Holmes struggle at the Reichenbach Falls. There is no mention of him in these notes, but he is well known.";
    expect(checkCitations(long, 8)).toMatchObject({ refused: false, uncited: true });
  });

  it("doesn't mistake ordinary answers for refusals", () => {
    expect(refusesInOwnWords("Three beryls were missing.")).toBe(false);
    expect(refusesInOwnWords("")).toBe(false);
  });
});
