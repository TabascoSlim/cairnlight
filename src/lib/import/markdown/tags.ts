// Tags: inline "#tags" and the ones listed in front matter.
//
// A tag is "#" at the start of a line or after whitespace, then letters,
// digits, "_", "-" or "/", and not only digits ("#123" is not a tag).

import { toStringList } from "./frontmatter";

const TAG_RE = /(^|\s)#([\p{L}\p{N}_/-]+)/gu;

/** Inline tags in one line of text, without the "#". Mask code and links out first. */
export function findTags(text: string): string[] {
  const tags: string[] = [];
  for (const m of text.matchAll(TAG_RE)) {
    const tag = m[2].replace(/\/+$/, "");
    if (tag && !/^[\d/]+$/.test(tag)) tags.push(tag);
  }
  return tags;
}

/**
 * Tags from front matter: "tags" (or "tag"), then each of `tagFields`, as a
 * list or a comma/space separated string, "#" optional, deduplicated.
 */
export function frontMatterTags(data: Record<string, unknown>, tagFields: readonly string[]): string[] {
  return uniqueCaseless(
    [data.tags ?? data.tag, ...tagFields.map((f) => data[f])]
      .flatMap((v) => toStringList(v, /[,\s]+/))
      .map((tag) => tag.replace(/^#/, "")),
  );
}

/** Drops empty values and repeats that differ only in case; the first spelling wins. */
export function uniqueCaseless(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((v) => {
    const key = v.toLowerCase();
    if (!v || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
