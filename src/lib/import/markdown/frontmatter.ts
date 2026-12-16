// Front matter: YAML between a "---" on line 1 and the next "---" line.
// Invalid YAML never throws; it's reported in `error`. Plain YAML, so this is
// useful for any Markdown, not only Obsidian.

import { parse as parseYaml } from "yaml";

export interface FrontMatter {
  data: Record<string, unknown>;
  /** Set when the block exists but isn't valid YAML, or isn't a set of key: value pairs. */
  error?: string;
  /** 1-based line where the body starts (1 if there's no front matter). */
  bodyStartLine: number;
}

export function readFrontMatter(lines: string[]): FrontMatter {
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
export function toStringList(value: unknown, separator: RegExp): string[] {
  const items = typeof value === "string" ? value.split(separator) : Array.isArray(value) ? value : [];
  return items
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter(Boolean);
}
