// Obsidian [[wikilinks]]: [[target#heading|alias]], [[target#^block]],
// ![[embed]], and "\|" as the alias separator inside tables.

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

/** Every wikilink in one line of text, with its column range so the caller can mask it out. */
export function findLinks(text: string, line: number): { link: Wikilink; start: number; end: number }[] {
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
