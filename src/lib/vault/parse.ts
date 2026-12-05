// Obsidian note parser: front matter, tags, aliases, headings and [[wikilinks]].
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

import { parse as parseYaml } from "yaml";

export interface Wikilink {
  /** Note name or path as written, e.g. "Irene Adler". "" means a link within the same note. */
  target: string;
  heading?: string;
  /** Block id from [[Note#^id]], without the "^". */
  block?: string;
  alias?: string;
  embed: boolean;
  /** Set when the target is a file Obsidian opens itself (image, PDF, audio, video), not a note. */
  attachment?: true;
  /** 1-based line in the file. */
  line: number;
}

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

  const frontMatterTags = uniqueCaseless(
    [fm.data.tags ?? fm.data.tag, ...tagFields.map((f) => fm.data[f])]
      .flatMap((v) => toStringList(v, /[,\s]+/))
      .map(stripHash),
  );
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

// ── front matter ────────────────────────────────────────────────────────────

function readFrontMatter(lines: string[]): {
  data: Record<string, unknown>;
  error?: string;
  bodyStartLine: number;
} {
  if (lines[0]?.trimEnd() !== "---") return { data: {}, bodyStartLine: 1 };
  const close = lines.findIndex((l, i) => i > 0 && l.trimEnd() === "---");
  if (close === -1) return { data: {}, bodyStartLine: 1 };

  const bodyStartLine = close + 2;
  const yamlText = lines.slice(1, close).join("\n");
  try {
    const data: unknown = parseYaml(yamlText);
    if (data === null || data === undefined) return { data: {}, bodyStartLine };
    if (typeof data !== "object" || Array.isArray(data)) {
      return { data: {}, error: "front matter is not a set of key: value pairs", bodyStartLine };
    }
    return { data: data as Record<string, unknown>, bodyStartLine };
  } catch (err) {
    return { data: {}, error: (err as Error).message, bodyStartLine };
  }
}

/** A YAML value that may be a list or a delimited string, as a clean list of strings. */
function toStringList(value: unknown, separator: RegExp): string[] {
  const items = typeof value === "string" ? value.split(separator) : Array.isArray(value) ? value : [];
  return items
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter(Boolean);
}

function stripHash(tag: string): string {
  return tag.replace(/^#/, "");
}

function uniqueCaseless(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((v) => {
    const key = v.toLowerCase();
    if (!v || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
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

// ── wikilinks ───────────────────────────────────────────────────────────────

/** File types Obsidian embeds or opens itself. A link to one of these is an attachment, never a note. */
export const ATTACHMENT_EXTENSIONS = new Set([
  "avif", "bmp", "gif", "jpeg", "jpg", "png", "svg", "webp", "heic", "tif", "tiff",
  "pdf",
  "flac", "m4a", "mp3", "ogg", "wav", "3gp",
  "mkv", "mov", "mp4", "ogv", "webm",
  "canvas", "base",
]);

/** True for "Pasted image 2024.png" or "files/report.PDF"; false for "Dr. Roylott" or "Note.md". */
export function isAttachment(target: string): boolean {
  const name = target.slice(target.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 && ATTACHMENT_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

const LINK_RE = /(!?)\[\[([^[\]\n]*)\]\]/g;

function findLinks(text: string, line: number): { link: Wikilink; start: number; end: number }[] {
  const found: { link: Wikilink; start: number; end: number }[] = [];
  for (const m of text.matchAll(LINK_RE)) {
    const link = parseLinkInner(m[2], m[1] === "!", line);
    if (link) found.push({ link, start: m.index, end: m.index + m[0].length });
  }
  return found;
}

function parseLinkInner(inner: string, embed: boolean, line: number): Wikilink | null {
  const pipe = inner.indexOf("|");
  let targetPart = pipe === -1 ? inner : inner.slice(0, pipe);
  const alias = pipe === -1 ? "" : inner.slice(pipe + 1).trim();
  // In a table, "|" must be escaped as "\|"; the backslash belongs to the separator.
  if (targetPart.endsWith("\\")) targetPart = targetPart.slice(0, -1);

  const hash = targetPart.indexOf("#");
  const target = (hash === -1 ? targetPart : targetPart.slice(0, hash)).trim();
  const sub = hash === -1 ? "" : targetPart.slice(hash + 1).trim();
  if (!target && !sub) return null;

  const link: Wikilink = { target, embed, line };
  if (sub.startsWith("^")) {
    if (sub.length > 1) link.block = sub.slice(1);
  } else if (sub) {
    link.heading = sub;
  }
  if (alias) link.alias = alias;
  if (isAttachment(target)) link.attachment = true;
  return link;
}

// ── tags ────────────────────────────────────────────────────────────────────

const TAG_RE = /(^|\s)#([\p{L}\p{N}_/-]+)/gu;

function findTags(text: string): string[] {
  const tags: string[] = [];
  for (const m of text.matchAll(TAG_RE)) {
    const tag = m[2].replace(/\/+$/, "");
    if (tag && !/^[\d/]+$/.test(tag)) tags.push(tag);
  }
  return tags;
}
