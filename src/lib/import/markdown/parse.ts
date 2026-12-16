// Obsidian note parser: front matter, tags, aliases, headings and [[wikilinks]].
// Front matter, tags and wikilinks each have their own file next to this one;
// this file walks the lines, skips code, and finds headings.
//
// Works line by line so every result carries a 1-based line number counted from
// the top of the file (front matter included), which is what citations need.
//
// Rules, following Obsidian's behaviour:
// - Front matter is YAML between a "---" on line 1 and the next "---" line.
//   Invalid YAML never throws; it's reported in `frontMatterError`.
// - Fenced code (``` or ~~~) and inline `code` hold no links, tags or headings.
// - A heading is 1–6 "#" followed by a space. "#tag" with no space is a tag.
// - A tag is "#" at the start of a line or after whitespace, then letters,
//   digits, "_", "-" or "/" — and not only digits ("#123" is not a tag).
// - Wikilinks: [[target#heading|alias]], [[target#^block]], ![[embed]],
//   and "\|" as the alias separator inside tables. Links in front matter
//   values count too, as they do in Obsidian's backlinks.
//
// Not handled (rare in practice, documented so it's a choice, not a bug):
// setext headings (underlined with ===), indented code blocks, %%comments%%
// and HTML comments, and inline code spans that continue onto the next line.

import { readFrontMatter, toStringList } from "./frontmatter";
import { findTags, frontMatterTags as tagsFromFrontMatter, uniqueCaseless } from "./tags";
import { findLinks, type Wikilink } from "./wikilinks";

export interface Heading {
  level: number;
  text: string;
  line: number;
}

export interface ParsedNote {
  frontMatter: Record<string, unknown>;
  /** Set when the front matter block exists but isn't valid YAML. */
  frontMatterError?: string;
  /** 1-based line where the body starts (1 if there's no front matter). */
  bodyStartLine: number;
  /** Every tag on the note, front matter first, deduplicated case-insensitively. */
  tags: string[];
  frontMatterTags: string[];
  inlineTags: { tag: string; line: number }[];
  aliases: string[];
  headings: Heading[];
  links: Wikilink[];
  /** Fenced code blocks, fence lines included. An unclosed fence runs to the end of the file. */
  codeBlocks: { startLine: number; endLine: number }[];
}

export interface ParseOptions {
  /**
   * More front matter fields whose values count as tags, e.g. ["topics", "tone"].
   * Only "tags" and "tag" count when this is empty, as in Obsidian.
   */
  tagFields?: readonly string[];
}

export function parseNote(content: string, { tagFields = [] }: ParseOptions = {}): ParsedNote {
  const lines = content.replace(/^﻿/, "").split(/\r?\n/);
  const fm = readFrontMatter(lines);

  const links: Wikilink[] = [];
  const headings: Heading[] = [];
  const inlineTags: { tag: string; line: number }[] = [];
  const codeBlocks: { startLine: number; endLine: number }[] = [];

  // Links written in front matter values, e.g. appears_in: "[[A Scandal in Bohemia]]"
  for (let i = 1; i < fm.bodyStartLine - 2; i++) {
    for (const { link } of findLinks(lines[i], i + 1)) links.push(link);
  }

  let fence: { char: string; length: number; startLine: number } | null = null;
  for (let i = fm.bodyStartLine - 1; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;

    if (fence) {
      const close = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) {
        codeBlocks.push({ startLine: fence.startLine, endLine: lineNo });
        fence = null;
      }
      continue;
    }
    const open = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    // A backtick fence's info string can't contain backticks (CommonMark); otherwise it's inline code.
    if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
      fence = { char: open[1][0], length: open[1].length, startLine: lineNo };
      continue;
    }

    let text = maskInlineCode(line);

    const heading = text.match(/^( {0,3})(#{1,6})[ \t]+(.*)$/);
    if (heading) {
      const raw = line.slice(heading[1].length + heading[2].length);
      const headingText = raw.replace(/(?:^|[ \t]+)#+[ \t]*$/, "").trim();
      if (headingText) headings.push({ level: heading[2].length, text: headingText, line: lineNo });
      // Blank out the marker so "## " isn't scanned for tags.
      text = " ".repeat(heading[1].length + heading[2].length) + text.slice(heading[1].length + heading[2].length);
    }

    for (const { link, start, end } of findLinks(text, lineNo)) {
      links.push(link);
      text = text.slice(0, start) + " ".repeat(end - start) + text.slice(end);
    }

    for (const tag of findTags(text)) inlineTags.push({ tag, line: lineNo });
  }
  if (fence) codeBlocks.push({ startLine: fence.startLine, endLine: lines.length });

  const frontMatterTags = tagsFromFrontMatter(fm.data, tagFields);
  return {
    frontMatter: fm.data,
    ...(fm.error !== undefined && { frontMatterError: fm.error }),
    bodyStartLine: fm.bodyStartLine,
    tags: uniqueCaseless([...frontMatterTags, ...inlineTags.map((t) => t.tag)]),
    frontMatterTags,
    inlineTags,
    aliases: toStringList(fm.data.aliases ?? fm.data.alias, /,/),
    headings,
    links,
    codeBlocks,
  };
}

// ── inline code ─────────────────────────────────────────────────────────────

/** Replace `code spans` with spaces of the same length, so columns stay put. */
function maskInlineCode(line: string): string {
  let out = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] !== "`") {
      out += line[i++];
      continue;
    }
    let n = 0;
    while (line[i + n] === "`") n++;
    const close = findBacktickRun(line, i + n, n);
    if (close === -1) {
      // No matching closer: the backticks are literal text.
      out += line.slice(i, i + n);
      i += n;
    } else {
      out += " ".repeat(close + n - i);
      i = close + n;
    }
  }
  return out;
}

/** Index of the next run of exactly `n` backticks at or after `from`, or -1. */
function findBacktickRun(line: string, from: number, n: number): number {
  let i = from;
  while (i < line.length) {
    if (line[i] !== "`") {
      i++;
      continue;
    }
    let run = 0;
    while (line[i + run] === "`") run++;
    if (run === n) return i;
    i += run;
  }
  return -1;
}
