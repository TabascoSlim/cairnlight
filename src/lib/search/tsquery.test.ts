import { describe, expect, it } from "vitest";
import { toOrTsquery } from "./search";

describe("toOrTsquery", () => {
  it("ORs the words, lowercased and deduplicated", () => {
    expect(toOrTsquery("Orange pips, orange PIPS")).toBe("orange | pips");
  });

  it("keeps only letters and digits, so tsquery syntax can't get through", () => {
    expect(toOrTsquery("a & !b | (c) <-> d:* 'e'")).toBe("a | b | c | d | e");
    expect(toOrTsquery("'); DROP TABLE notes; --")).toBe("drop | table | notes");
  });

  it("keeps accented letters and numbers", () => {
    expect(toOrTsquery("café 1891")).toBe("café | 1891");
  });

  it("returns null when there are no words", () => {
    expect(toOrTsquery("?! ... --")).toBeNull();
    expect(toOrTsquery("")).toBeNull();
  });

  it("caps very long queries at 32 distinct words", () => {
    const q = Array.from({ length: 50 }, (_, i) => `w${i}`).join(" ");
    expect(toOrTsquery(q)?.split(" | ")).toHaveLength(32);
  });
});
