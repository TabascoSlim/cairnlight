// Plain-text importer (.txt). No headings, tags, links or metadata: blank lines
// separate paragraphs, and paragraphs are packed into passages of up to 300
// words, the same way as Markdown. Passages are located by line range.

import { chunkNote } from "../chunk";
import type { Importer } from "../passage";

export const textImporter: Importer = {
  name: "text",
  extensions: [".txt"],
  importFile(file) {
    const passages = chunkNote(file.content, { bodyStartLine: 1, headings: [], codeBlocks: [] }).map((c) => ({
      sourcePath: file.path,
      index: c.index,
      headingPath: [],
      location: { kind: "lines" as const, start: c.startLine, end: c.endLine },
      text: c.text,
      wordCount: c.wordCount,
      tags: [],
      metadata: {},
    }));
    return { ...file, tags: [], aliases: [], metadata: {}, links: [], passages };
  },
};
