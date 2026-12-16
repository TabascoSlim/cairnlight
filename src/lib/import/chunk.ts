// Splits a document into passages for search and citations. Shared by the
// Markdown and plain-text importers.
//
// 1. Split at headings. Each section keeps its heading path, e.g.
//    ["The Adventure of the Speckled Band", "The solution"].
// 2. Inside a section, pack whole blocks (paragraphs, list runs, code blocks)
//    into chunks of at most `maxWords` words. A block is only cut when it is
//    bigger than `maxWords` on its own: first at line breaks, then by words.
// 3. Every chunk records its first and last line in the file, so a citation
//    can open the note at the exact passage.
//
// A section that has a heading and nothing else produces no chunk; its heading
// still appears in the path of the sections under it.

import type { Heading } from "./markdown/parse";

/** What the splitter needs to know about a document's layout. Plain text has no headings or code. */
export interface Outline {
  /** 1-based line where the body starts; lines before it (front matter) are never in a passage. */
  bodyStartLine: number;
  headings: Heading[];
  /** Fenced code blocks, fence lines included. A code block is kept whole when it fits. */
  codeBlocks: { startLine: number; endLine: number }[];
}

export interface Chunk {
  index: number;
  headingPath: string[];
  /** 1-based, inclusive, counted from the top of the file. */
  startLine: number;
  endLine: number;
  text: string;
  wordCount: number;
}

export const DEFAULT_MAX_WORDS = 300;

interface Unit {
  start: number;
  end: number;
  words: number;
  /** Set only for pieces of an over-long line, which can't be rebuilt from line numbers. */
  text?: string;
  isHeading?: boolean;
}

const countWords = (s: string) => s.split(/\s+/).filter(Boolean).length;

export function chunkNote(
  content: string,
  parsed: Outline,
  options: { maxWords?: number } = {},
): Chunk[] {
  const maxWords = options.maxWords ?? DEFAULT_MAX_WORDS;
  const lines = content.replace(/^﻿/, "").split(/\r?\n/);
  const lineAt = (n: number) => lines[n - 1] ?? "";
  const headings = parsed.headings.filter((h) => h.line >= parsed.bodyStartLine);

  // Sections: [start, end, headingPath]. Text before the first heading has an empty path.
  const sections: { start: number; end: number; path: string[]; headingLine?: number }[] = [];
  const firstHeading = headings[0]?.line ?? lines.length + 1;
  if (firstHeading > parsed.bodyStartLine) {
    sections.push({ start: parsed.bodyStartLine, end: firstHeading - 1, path: [] });
  }
  const stack: { level: number; text: string }[] = [];
  headings.forEach((h, i) => {
    while (stack.length && stack[stack.length - 1].level >= h.level) stack.pop();
    stack.push({ level: h.level, text: h.text });
    const end = (headings[i + 1]?.line ?? lines.length + 1) - 1;
    sections.push({ start: h.line, end, path: stack.map((s) => s.text), headingLine: h.line });
  });

  const chunks: Chunk[] = [];
  const emit = (group: Unit[], path: string[]) => {
    if (group.length === 0 || group.every((u) => u.isHeading)) return;
    const startLine = group[0].start;
    const endLine = group[group.length - 1].end;
    const text =
      group.length === 1 && group[0].text !== undefined
        ? group[0].text
        : lines.slice(startLine - 1, endLine).join("\n").trim();
    chunks.push({ index: chunks.length, headingPath: path, startLine, endLine, text, wordCount: countWords(text) });
  };

  for (const section of sections) {
    const units = splitOversized(blocksIn(section, parsed, lineAt), maxWords, lineAt);
    let group: Unit[] = [];
    let groupWords = 0;
    for (const unit of units) {
      if (unit.text !== undefined) {
        // A piece of an over-long line stands alone.
        emit(group, section.path);
        emit([unit], section.path);
        group = [];
        groupWords = 0;
        continue;
      }
      if (group.length && groupWords + unit.words > maxWords) {
        emit(group, section.path);
        group = [];
        groupWords = 0;
      }
      group.push(unit);
      groupWords += unit.words;
    }
    emit(group, section.path);
  }
  return chunks;
}

/** Non-blank blocks in a section: the heading line, code blocks, and runs of non-blank lines. */
function blocksIn(
  section: { start: number; end: number; headingLine?: number },
  parsed: Outline,
  lineAt: (n: number) => string,
): Unit[] {
  const blocks: Unit[] = [];
  const wordsIn = (a: number, b: number) => {
    let n = 0;
    for (let l = a; l <= b; l++) n += countWords(lineAt(l));
    return n;
  };

  let l = section.start;
  while (l <= section.end) {
    if (l === section.headingLine) {
      blocks.push({ start: l, end: l, words: countWords(lineAt(l)), isHeading: true });
      l++;
      continue;
    }
    const code = parsed.codeBlocks.find((c) => c.startLine === l);
    if (code) {
      const end = Math.min(code.endLine, section.end);
      blocks.push({ start: l, end, words: wordsIn(l, end) });
      l = end + 1;
      continue;
    }
    if (!lineAt(l).trim()) {
      l++;
      continue;
    }
    const start = l;
    while (
      l + 1 <= section.end &&
      lineAt(l + 1).trim() &&
      !parsed.codeBlocks.some((c) => c.startLine === l + 1)
    ) {
      l++;
    }
    blocks.push({ start, end: l, words: wordsIn(start, l) });
    l++;
  }
  return blocks;
}

/** Break blocks over `maxWords` into lines, and lines over `maxWords` into word pieces. */
function splitOversized(blocks: Unit[], maxWords: number, lineAt: (n: number) => string): Unit[] {
  const out: Unit[] = [];
  for (const b of blocks) {
    if (b.words <= maxWords) {
      out.push(b);
      continue;
    }
    for (let l = b.start; l <= b.end; l++) {
      const words = lineAt(l).split(/\s+/).filter(Boolean);
      if (words.length === 0) continue;
      if (words.length <= maxWords) {
        out.push({ start: l, end: l, words: words.length });
        continue;
      }
      for (let i = 0; i < words.length; i += maxWords) {
        const piece = words.slice(i, i + maxWords);
        out.push({ start: l, end: l, words: piece.length, text: piece.join(" ") });
      }
    }
  }
  return out;
}
