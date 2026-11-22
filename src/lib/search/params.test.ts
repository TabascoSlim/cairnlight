import { describe, expect, it } from "vitest";
import { readSearchParams } from "./params";

const read = (params: Record<string, string>) => readSearchParams((k) => params[k]);

describe("readSearchParams", () => {
  it("defaults to hybrid, no tag, 10 results", () => {
    expect(read({ q: "adder" })).toEqual({ q: "adder", mode: "hybrid", tag: "", limit: 10 });
  });

  it("accepts the three modes and ignores anything else", () => {
    expect(read({ mode: "keyword" }).mode).toBe("keyword");
    expect(read({ mode: "semantic" }).mode).toBe("semantic");
    expect(read({ mode: "DROP" }).mode).toBe("hybrid");
  });

  it("clamps the limit to 1–50 and ignores junk", () => {
    expect(read({ limit: "500" }).limit).toBe(50);
    expect(read({ limit: "0" }).limit).toBe(10);
    expect(read({ limit: "abc" }).limit).toBe(10);
    expect(read({ limit: "2.5" }).limit).toBe(10);
  });

  it("caps the query and tag length", () => {
    expect(read({ q: "x".repeat(900) }).q).toHaveLength(500);
    expect(read({ tag: "  y".repeat(100) }).tag.length).toBeLessThanOrEqual(100);
  });
});
