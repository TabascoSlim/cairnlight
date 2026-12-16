import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { chunkNote, type Chunk } from "./chunk";
import { listMarkdownFiles } from "./files";
import { parseNote } from "./markdown/parse";

const md = (...lines: string[]) => lines.join("\n");
const chunk = (content: string, maxWords?: number) => chunkNote(content, parseNote(content), { maxWords });
const words = (n: number, w = "word") => Array.from({ length: n }, () => w).join(" ");

describe("sections", () => {
  it("returns one chunk for a note with no headings", () => {
    expect(chunk(md("Just some text.", "Second line."))).toEqual([
      { index: 0, headingPath: [], startLine: 1, endLine: 2, text: "Just some text.\nSecond line.", wordCount: 5 },
    ]);
  });

  it("returns nothing for an empty note or one with only front matter", () => {
    expect(chunk("")).toEqual([]);
    expect(chunk(md("---", "type: x", "---", ""))).toEqual([]);
  });

  it("leaves front matter out and counts lines from the top of the file", () => {
    const [c] = chunk(md("---", "type: x", "---", "", "Body text"));
    expect(c).toMatchObject({ startLine: 5, endLine: 5, text: "Body text" });
  });

  it("splits at headings and keeps the heading line in its chunk", () => {
    const cs = chunk(md("# Title", "Intro.", "", "## Part A", "Alpha.", "## Part B", "Beta."));
    expect(cs.map((c) => [c.headingPath, c.startLine, c.endLine, c.text])).toEqual([
      [["Title"], 1, 2, "# Title\nIntro."],
      [["Title", "Part A"], 4, 5, "## Part A\nAlpha."],
      [["Title", "Part B"], 6, 7, "## Part B\nBeta."],
    ]);
  });

  it("builds the heading path from levels, popping back up", () => {
    const cs = chunk(md("# A", "a", "## B", "b", "### C", "c", "## D", "d", "# E", "e"));
    expect(cs.map((c) => c.headingPath)).toEqual([["A"], ["A", "B"], ["A", "B", "C"], ["A", "D"], ["E"]]);
  });

  it("handles skipped heading levels", () => {
    const cs = chunk(md("# A", "a", "### Deep", "x", "## Mid", "y"));
    expect(cs.map((c) => c.headingPath)).toEqual([["A"], ["A", "Deep"], ["A", "Mid"]]);
  });

  it("gives text before the first heading an empty path", () => {
    expect(chunk(md("Preamble.", "# Title", "Body."))[0]).toMatchObject({ headingPath: [], text: "Preamble." });
  });

  it("skips a heading with no content of its own, but its children keep it in their path", () => {
    const cs = chunk(md("# Title", "", "## Only child", "Text."));
    expect(cs).toHaveLength(1);
    expect(cs[0]).toMatchObject({ headingPath: ["Title", "Only child"], startLine: 3 });
  });

  it("does not treat # lines inside code fences as headings", () => {
    const cs = chunk(md("# Real", "```", "# not a heading", "```"));
    expect(cs).toHaveLength(1);
    expect(cs[0].endLine).toBe(4);
  });

  it("trims blank lines from the edges of a chunk", () => {
    expect(chunk(md("", "", "Text", "", ""))[0]).toMatchObject({ startLine: 3, endLine: 3, text: "Text" });
  });

  it("numbers chunks in order", () => {
    expect(chunk(md("# A", "a", "# B", "b", "# C", "c")).map((c) => c.index)).toEqual([0, 1, 2]);
  });
});

describe("long sections", () => {
  it("packs paragraphs up to maxWords without cutting a paragraph", () => {
    const content = md("# T", words(4, "a"), "", words(4, "b"), "", words(4, "c"));
    const cs = chunk(content, 10);
    expect(cs.map((c) => [c.startLine, c.endLine])).toEqual([
      [1, 4], // heading (2 words) + a (4) + b (4) = 10
      [6, 6],
    ]);
    expect(cs[0].text).toBe(md("# T", words(4, "a"), "", words(4, "b")));
    expect(cs.every((c) => c.headingPath[0] === "T")).toBe(true);
  });

  it("splits a paragraph bigger than maxWords at line boundaries", () => {
    const content = md(words(6, "a"), words(6, "b"), words(6, "c"));
    expect(chunk(content, 10).map((c) => [c.startLine, c.endLine])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
  });

  it("splits a single line bigger than maxWords by words, all on that line", () => {
    const cs = chunk(words(25), 10);
    expect(cs.map((c) => c.wordCount)).toEqual([10, 10, 5]);
    expect(cs.every((c) => c.startLine === 1 && c.endLine === 1)).toBe(true);
  });

  it("keeps a fenced code block with blank lines together", () => {
    const content = md("Intro words here.", "", "```", "line one", "", "line two", "```", "", "Outro.");
    const cs = chunk(content, 6); // intro 3 + code 6 > 6, code 6 + outro 1 > 6
    expect(cs.map((c) => [c.startLine, c.endLine])).toEqual([
      [1, 1],
      [3, 7],
      [9, 9],
    ]);
  });

  it("never exceeds maxWords", () => {
    const content = md("# T", words(50), "", words(7), "", words(120), "more", words(3));
    for (const c of chunk(content, 40)) expect(c.wordCount).toBeLessThanOrEqual(40);
  });
});

describe("the sample vault", () => {
  const root = path.join(process.cwd(), "sample-vault");

  it("covers every non-blank body line exactly once (heading-only lines aside), with consistent text", async () => {
    for (const file of await listMarkdownFiles(root)) {
      const content = await readFile(file, "utf8");
      const parsed = parseNote(content);
      const lines = content.split(/\r?\n/);
      const cs: Chunk[] = chunkNote(content, parsed);
      const headingLines = new Set(parsed.headings.map((h) => h.line));

      const covered = new Map<number, number>();
      for (const c of cs) {
        expect(c.text, file).toBe(lines.slice(c.startLine - 1, c.endLine).join("\n").trim());
        expect(c.wordCount, file).toBe(c.text.split(/\s+/).filter(Boolean).length);
        for (let l = c.startLine; l <= c.endLine; l++) covered.set(l, (covered.get(l) ?? 0) + 1);
      }
      for (let l = parsed.bodyStartLine; l <= lines.length; l++) {
        if (!lines[l - 1].trim() || headingLines.has(l)) continue;
        expect(covered.get(l), `${file}:${l}`).toBe(1);
      }
    }
  });
});
