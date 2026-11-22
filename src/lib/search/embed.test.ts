// Uses the real local model. The first run downloads it (~23 MB) into .cache/.
import { describe, expect, it } from "vitest";
import { EMBEDDING_DIMENSIONS, embedPassages, embedQuery, passageText } from "./embed";

const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);

describe("passageText", () => {
  it("puts the note title and heading path above the passage", () => {
    expect(passageText("Irene Adler", ["Irene Adler", "In the story"], "She sees through it.")).toBe(
      "Irene Adler > In the story\n\nShe sees through it.",
    );
  });

  it("adds the title when the heading path doesn't start with it", () => {
    expect(passageText("Home", ["Stories"], "List")).toBe("Home > Stories\n\nList");
    expect(passageText("Home", [], "Text")).toBe("Home\n\nText");
  });
});

describe("embeddings", { timeout: 120_000 }, () => {
  it(`returns ${EMBEDDING_DIMENSIONS}-dimension unit vectors`, async () => {
    const [v] = await embedPassages(["A passage about a speckled band."]);
    expect(v).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(Math.sqrt(dot(v, v))).toBeCloseTo(1, 4);
  });

  it("returns nothing for no input", async () => {
    expect(await embedPassages([])).toEqual([]);
  });

  it("is deterministic, and batching doesn't change the result", async () => {
    const texts = ["The goose had a blue stone in its crop.", "Holmes plays the violin."];
    const batch = await embedPassages(texts);
    const single = await embedPassages([texts[1]]);
    expect(dot(batch[1], single[0])).toBeCloseTo(1, 4);
  });

  it("puts a question closest to the passage that answers it, with no shared keywords", async () => {
    const passages = await embedPassages([
      "Roylott trained a swamp adder to climb down the bell-pull and bite whoever slept in the bed.",
      "Holmes posts five orange pips to Captain James Calhoun of the Lone Star.",
      "Neville St. Clair earned more begging as Hugh Boone than as a reporter.",
    ]);
    const cases: [string, number][] = [
      ["who killed the doctor with a snake?", 0],
      ["what did the detective mail to the sea captain?", 1],
      ["which businessman was secretly a beggar?", 2],
    ];
    for (const [question, want] of cases) {
      const q = await embedQuery(question);
      const scores = passages.map((p) => dot(q, p));
      expect(scores.indexOf(Math.max(...scores)), question).toBe(want);
    }
  });
});
