// The common shape every importer produces. An importer turns one file into an
// ImportedDocument: the document's own details plus a list of passages. Every
// step after that (storing, embedding, search, answers, citations, evals) works
// on this shape and never needs to know the file type.

import type { SourceFile } from "./files";
import type { Wikilink } from "./markdown/wikilinks";

/**
 * Where a passage sits in its file, so a citation can point there.
 * - lines: Markdown and plain text. 1-based, inclusive, counted from the top of the file.
 * - page: PDF (not imported yet). 1-based.
 * - section: Word (not imported yet). The heading path of the section.
 */
export type PassageLocation =
  | { kind: "lines"; start: number; end: number }
  | { kind: "page"; page: number }
  | { kind: "section"; path: string[] };

export interface Passage {
  /** The file it came from, relative to the collection folder, with forward slashes. */
  sourcePath: string;
  /** Order within the file, from 0. */
  index: number;
  /** Headings above the passage, outermost first; empty when there are none. */
  headingPath: string[];
  location: PassageLocation;
  text: string;
  wordCount: number;
  /** The document's tags. Stored once per document, not per passage. */
  tags: string[];
  /** The document's metadata (front matter for Markdown). Stored once per document. */
  metadata: Record<string, unknown>;
}

export interface ImportedDocument extends SourceFile {
  tags: string[];
  aliases: string[];
  metadata: Record<string, unknown>;
  /** Metadata that couldn't be read (bad front matter). The document is still imported. */
  metadataError?: string;
  /** Links to other documents. Only Markdown has them. */
  links: Wikilink[];
  passages: Passage[];
}

export interface ImportOptions {
  /** More front matter fields whose values count as tags (Markdown only). */
  tagFields?: readonly string[];
}

export interface Importer {
  /** Short name for messages, e.g. "markdown". */
  name: string;
  /** Lower-case file extensions it reads, with the dot, e.g. [".md"]. */
  extensions: readonly string[];
  /** Turns a file that has been read into a document. Pure: no I/O. Throws on a file it can't handle. */
  importFile(file: SourceFile, options?: ImportOptions): ImportedDocument;
}
