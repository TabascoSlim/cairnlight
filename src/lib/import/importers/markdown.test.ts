import { describe, expect, it } from "vitest";
import { chunkNote } from "../chunk";
import type { SourceFile } from "../files";
import { importerFor } from "../index";
import { parseNote } from "../markdown/parse";
import { markdownImporter } from "./markdown";

const file = (content: string): SourceFile => ({
  path: "Cases/Speckled Band.md",
  title: "Speckled Band",
  content,
  hash: "h",
  lineCount: content.split(/\r?\n/).length,
  wordCount: content.split(/\s+/).filter(Boolean).length,
  mtime: new Date(0),
});

const note = [
  "---",
  "tags: [case]",
  "aliases: [The Speckled Band]",
  "topics: poison",
  "---",
  "# The Speckled Band",
  "",
  "Helen Stoner visits [[Sherlock Holmes]]. #client",
  "",
  "## The solution",
  "",
  "A swamp adder.",
].join("\n");

describe("markdownImporter", () => {
  it("is the importer for .md files, in any case", () => {
    expect(importerFor("a/b.md")).toBe(markdownImporter);
    expect(importerFor("B.MD")).toBe(markdownImporter);
    expect(importerFor("photo.png")).toBeUndefined();
  });

  it("gives the same passages as the parser and splitter, located by lines", () => {
    const doc = markdownImporter.importFile(file(note));
    const chunks = chunkNote(note, parseNote(note));
    expect(doc.passages.map((p) => [p.index, p.headingPath, p.location.kind === "lines" && [p.location.start, p.location.end], p.text, p.wordCount])).toEqual(
      chunks.map((c) => [c.index, c.headingPath, [c.startLine, c.endLine], c.text, c.wordCount]),
    );
    expect(doc.passages[1]).toMatchObject({
      sourcePath: "Cases/Speckled Band.md",
      headingPath: ["The Speckled Band", "The solution"],
      location: { kind: "lines", start: 10, end: 12 },
    });
  });

  it("carries the note's tags, aliases, front matter and links", () => {
    const doc = markdownImporter.importFile(file(note), { tagFields: ["topics"] });
    expect(doc.tags).toEqual(["case", "poison", "client"]);
    expect(doc.aliases).toEqual(["The Speckled Band"]);
    expect(doc.metadata).toEqual({ tags: ["case"], aliases: ["The Speckled Band"], topics: "poison" });
    expect(doc.links.map((l) => l.target)).toEqual(["Sherlock Holmes"]);
    expect(doc.passages[0].tags).toEqual(doc.tags);
    expect(doc.passages[0].metadata).toEqual(doc.metadata);
    expect(doc.metadataError).toBeUndefined();
  });

  it("reports bad front matter without failing the import", () => {
    const doc = markdownImporter.importFile(file("---\ntags: [unclosed\n---\nBody text."));
    expect(doc.metadataError).toEqual(expect.any(String));
    expect(doc.passages.map((p) => p.text)).toEqual(["Body text."]);
  });
});
