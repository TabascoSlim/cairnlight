// Markdown importer (.md), with Obsidian's extras: front matter, tags, aliases,
// [[wikilinks]] and headings. Passages are split at headings and blank lines
// and located by line range.

import { chunkNote } from "../chunk";
import { parseNote } from "../markdown/parse";
import type { Importer } from "../passage";

export const markdownImporter: Importer = {
  name: "markdown",
  extensions: [".md"],
  importFile(file, { tagFields = [] } = {}) {
    const parsed = parseNote(file.content, { tagFields });
    const passages = chunkNote(file.content, parsed).map((c) => ({
      sourcePath: file.path,
      index: c.index,
      headingPath: c.headingPath,
      location: { kind: "lines" as const, start: c.startLine, end: c.endLine },
      text: c.text,
      wordCount: c.wordCount,
      tags: parsed.tags,
      metadata: parsed.frontMatter,
    }));
    return {
      ...file,
      tags: parsed.tags,
      aliases: parsed.aliases,
      metadata: parsed.frontMatter,
      ...(parsed.frontMatterError !== undefined && { metadataError: parsed.frontMatterError }),
      links: parsed.links,
      passages,
    };
  },
};
