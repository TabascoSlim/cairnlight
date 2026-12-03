// Checks the [n] citations in an answer against the passages that were sent.
//
// The model is told to cite every claim with [n], where n is a passage number.
// Models (small local ones especially) sometimes cite a passage that doesn't
// exist, group them ([1, 2]) or use ranges ([1-3]). This normalises valid
// citations to [1][2] and strips any that point at a passage that wasn't sent,
// so every citation the reader sees opens a real passage.

/** The exact phrase the model is told to use when the passages don't answer the question. */
export const REFUSAL = "I don't know based on your notes.";

export interface CitationCheck {
  /** The answer with invalid citations removed and groups split into [1][2]. */
  text: string;
  /** Valid passage numbers, in order of first use. */
  cited: number[];
  /** Passage numbers that were cited but weren't sent. */
  invalid: number[];
  refused: boolean;
  /** An answer (not a refusal) with no valid citations at all. */
  uncited: boolean;
}

// [1]  [1, 2]  [1-3]  [2–4]; not [[wikilinks]], [text](links) or [^footnotes].
const GROUP_RE = /([ \t]*)(?<!\[)\[(\d+(?:\s*[-–,]\s*\d+)*)\](?![(\]])/g;
const SINGLE_RE = /(?<!\[)\[(\d+)\](?![(\]])/g;
const MAX_RANGE = 50;

export function checkCitations(answer: string, sourceCount: number): CitationCheck {
  const cited: number[] = [];
  const invalid: number[] = [];
  const note = (list: number[], n: number) => {
    if (!list.includes(n)) list.push(n);
  };

  const text = answer
    .replace(GROUP_RE, (_match, space: string, group: string) => {
      const valid: number[] = [];
      for (const n of expandGroup(group)) {
        if (n >= 1 && n <= sourceCount) {
          if (!valid.includes(n)) valid.push(n);
          note(cited, n);
        } else {
          note(invalid, n);
        }
      }
      return valid.length ? space + valid.map((n) => `[${n}]`).join("") : "";
    })
    .trim();

  const refused = isRefusal(text) || (cited.length === 0 && refusesInOwnWords(text));
  return { text, cited, invalid, refused, uncited: !refused && cited.length === 0 };
}

function expandGroup(group: string): number[] {
  const out: number[] = [];
  for (const part of group.split(",")) {
    const [a, b] = part.split(/[-–]/).map((s) => Number(s.trim()));
    if (b === undefined) {
      out.push(a);
    } else {
      for (let n = a; n <= Math.min(b, a + MAX_RANGE); n++) out.push(n);
    }
  }
  return out;
}

/** True when the answer opens with the refusal phrase (case and apostrophe style ignored). */
export function isRefusal(answer: string): boolean {
  const normalised = answer.trim().toLowerCase().replace(/[’‘]/g, "'");
  return normalised.startsWith(REFUSAL.toLowerCase().replace(/\.$/, ""));
}

// "I don't know", "is not mentioned in the passages", "the notes don't say",
// "there is no information about"... Small models often refuse honestly but
// not in the exact words they were given.
const OWN_WORDS_RE = new RegExp(
  [
    String.raw`\bi (?:don't|do not) know\b`,
    String.raw`\b(?:is|are|was|were) not (?:mentioned|stated|given|provided|included|specified|named|found|described)\b`,
    String.raw`\b(?:the )?(?:provided )?(?:passages|notes|text) (?:don't|do not|does not|doesn't) (?:say|mention|contain|state|include|specify|name|give|provide)\b`,
    String.raw`\bno (?:information|mention|details?)\b`,
    String.raw`\b(?:cannot|can't|unable to) (?:answer|find|determine|tell)\b`,
  ].join("|"),
);
/** Refusals longer than this are more likely an answer with a caveat than a refusal. */
const MAX_OWN_WORDS_REFUSAL = 280;

/**
 * True for a short answer that says it doesn't know without using the exact
 * phrase. Only applied to answers with no valid citations: an answer that
 * cites a passage and then says "I don't know the rest" is still an answer.
 */
export function refusesInOwnWords(answer: string): boolean {
  const text = answer.trim().toLowerCase().replace(/[’‘]/g, "'");
  return text.length > 0 && text.length <= MAX_OWN_WORDS_REFUSAL && OWN_WORDS_RE.test(text);
}

export type AnswerPart = { type: "text"; text: string } | { type: "cite"; n: number };

/** Splits a checked answer into text and [n] parts, for rendering citations as links. */
export function splitCitations(text: string): AnswerPart[] {
  const parts: AnswerPart[] = [];
  let last = 0;
  for (const m of text.matchAll(SINGLE_RE)) {
    if (m.index > last) parts.push({ type: "text", text: text.slice(last, m.index) });
    parts.push({ type: "cite", n: Number(m[1]) });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ type: "text", text: text.slice(last) });
  return parts;
}

/**
 * Obsidian links copied from a passage into an answer, shown as the text
 * Obsidian would show: [[Note]] → Note, [[Note|label]] → label,
 * [[Note#Heading]] → Note > Heading, ![[file.png]] → file.png.
 */
export function plainWikilinks(text: string): string {
  return text.replace(/!?\[\[([^\[\]\n]+?)\]\]/g, (_, inner: string) => {
    const [target, label] = inner.split("|");
    if (label?.trim()) return label.trim();
    const [note, ...rest] = target.split("#");
    const heading = rest.join("#").replace(/^\^/, "").trim();
    return heading ? `${note.trim()} > ${heading}` : note.trim();
  });
}
