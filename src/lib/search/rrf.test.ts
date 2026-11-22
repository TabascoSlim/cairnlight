import { describe, expect, it } from "vitest";
import { reciprocalRankFusion } from "./rrf";

describe("reciprocalRankFusion", () => {
  it("returns nothing for no lists or empty lists", () => {
    expect(reciprocalRankFusion([])).toEqual([]);
    expect(reciprocalRankFusion([[], []])).toEqual([]);
  });

  it("keeps a single list's order, scoring 1 / (k + rank)", () => {
    const fused = reciprocalRankFusion([[7, 3, 9]], 60);
    expect(fused.map((f) => f.id)).toEqual([7, 3, 9]);
    expect(fused[0].score).toBeCloseTo(1 / 61);
    expect(fused[2].score).toBeCloseTo(1 / 63);
  });

  it("ranks something both lists found above things only one list found", () => {
    // 5 is 3rd and 3rd; 1 and 2 are each 1st in only one list.
    const fused = reciprocalRankFusion([
      [1, 4, 5],
      [2, 6, 5],
    ]);
    expect(fused[0].id).toBe(5);
    expect(fused[0].score).toBeCloseTo(2 / 63);
  });

  it("records each item's 1-based rank in every list, or null", () => {
    const fused = reciprocalRankFusion([
      [1, 2],
      [2, 3],
    ]);
    expect(Object.fromEntries(fused.map((f) => [f.id, f.ranks]))).toEqual({
      1: [1, null],
      2: [2, 1],
      3: [null, 2],
    });
  });

  it("counts only the first occurrence of an id within a list", () => {
    const fused = reciprocalRankFusion([[1, 1, 2]], 60);
    expect(fused.find((f) => f.id === 1)?.score).toBeCloseTo(1 / 61);
    expect(fused.find((f) => f.id === 2)?.ranks).toEqual([3]);
  });

  it("a smaller k rewards top ranks more", () => {
    // With small k, being 1st in one list beats being 3rd in both.
    const lists = [
      [1, 4, 2],
      [3, 5, 2],
    ];
    expect(reciprocalRankFusion(lists, 0.5)[0].id).not.toBe(2);
    expect(reciprocalRankFusion(lists, 60)[0].id).toBe(2);
  });

  it("breaks score ties by best single rank, then by id", () => {
    const fused = reciprocalRankFusion([
      [10, 20],
      [20, 10],
      [30, 40],
    ]);
    // 10 and 20 tie on score; both have a best rank of 1, so the lower id wins.
    expect(fused.slice(0, 2).map((f) => f.id)).toEqual([10, 20]);
  });
});
