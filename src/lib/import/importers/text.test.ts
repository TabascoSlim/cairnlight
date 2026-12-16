import { describe, expect, it } from "vitest";
import type { SourceFile } from "../files";
import { importerFor } from "../index";
import { textImporter } from "./text";

const file = (content: string, path = "notes/plain.txt"): SourceFile => ({
  path,
  title: "plain",
  content,
  hash: "h",
  lineCount: content.split(/\r?\n/).length,
  wordCount: content.split(/\s+/).filter(Boolean).length,
  mtime: new Date(0),
});
const words = (n: number, w = "word") => Array.from({ length: n }, () => w).join(" ");

describe("textImporter", () => {
  it("is the importer for .txt files, in any case", () => {
    expect(importerFor("a/b.txt")).toBe(textImporter);
    expect(importerFor("README.TXT")).toBe(textImporter);
  });

  it("keeps the line numbers of each paragraph", () => {
    const doc = textImporter.importFile(file(["First line.", "Still first.", "", "", "Second paragraph."].join("\n")));
    expect(doc.passages).toEqual([
      {
        sourcePath: "notes/plain.txt",
        index: 0,
        headingPath: [],
        location: { kind: "lines", start: 1, end: 5 },
        text: "First line.\nStill first.\n\n\nSecond paragraph.",
        wordCount: 6,
        tags: [],
        metadata: {},
      },
    ]);
  });

  it("starts a new passage at a blank line once 300 words are reached", () => {
    const doc = textImporter.importFile(file([words(200, "a"), "", words(200, "b"), "", words(50, "c")].join("\n")));
    expect(doc.passages.map((p) => [p.location, p.wordCount])).toEqual([
      [{ kind: "lines", start: 1, end: 1 }, 200],
      [{ kind: "lines", start: 3, end: 5 }, 250],
    ]);
  });

  it("splits one paragraph longer than 300 words at line breaks", () => {
    const doc = textImporter.importFile(file([words(250, "a"), words(100, "b")].join("\n")));
    expect(doc.passages.map((p) => p.location)).toEqual([
      { kind: "lines", start: 1, end: 1 },
      { kind: "lines", start: 2, end: 2 },
    ]);
  });

  it("treats Markdown syntax as plain text: no headings, tags, links or front matter", () => {
    const content = ["---", "tags: [x]", "---", "# Not a heading", "See [[Other]] #tag"].join("\n");
    const doc = textImporter.importFile(file(content));
    expect(doc.tags).toEqual([]);
    expect(doc.links).toEqual([]);
    expect(doc.metadata).toEqual({});
    expect(doc.passages).toHaveLength(1);
    expect(doc.passages[0].headingPath).toEqual([]);
    expect(doc.passages[0].location).toEqual({ kind: "lines", start: 1, end: 5 });
    expect(doc.passages[0].text).toBe(content);
  });

  it("handles Windows line endings and a byte-order mark", () => {
    const doc = textImporter.importFile(file("﻿One.\r\n\r\nTwo."));
    expect(doc.passages.map((p) => [p.location, p.text])).toEqual([[{ kind: "lines", start: 1, end: 3 }, "One.\n\nTwo."]]);
  });

  it("gives no passages for an empty or blank file", () => {
    expect(textImporter.importFile(file("")).passages).toEqual([]);
    expect(textImporter.importFile(file("  \n\n \t\n")).passages).toEqual([]);
  });

  it("keeps the file's own details", () => {
    const doc = textImporter.importFile(file("Hi."));
    expect(doc).toMatchObject({ path: "notes/plain.txt", title: "plain", hash: "h", aliases: [] });
  });
});
