import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

// Finds and reads the files in a collection folder. File-type specific work
// happens later, in the importers.

/** A file as read from disk, before any importer has looked at it. */
export interface SourceFile {
  /** Relative to the collection folder, always with forward slashes. */
  path: string;
  /** File name without its extension (Obsidian's note name for Markdown). */
  title: string;
  content: string;
  hash: string;
  lineCount: number;
  wordCount: number;
  mtime: Date;
}

// Folders Obsidian and git keep for themselves, plus the usual attachment folder.
const SKIP_DIRS = new Set([".obsidian", ".trash", ".git", "attachments"]);

/**
 * Every file under `root` whose extension is in `extensions` (lower case, with
 * the dot), sorted by path. Skips hidden folders and the folders above.
 */
export async function listSourceFiles(root: string, extensions: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith(".") && entry.isDirectory()) continue;
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && extensions.includes(path.extname(entry.name).toLowerCase())) out.push(full);
    }
  }
  await walk(root);
  return out.sort();
}

/** Every .md file under `root`, sorted by path. */
export function listMarkdownFiles(root: string): Promise<string[]> {
  return listSourceFiles(root, [".md"]);
}

export async function readSourceFile(root: string, fullPath: string): Promise<SourceFile> {
  const [content, info] = await Promise.all([readFile(fullPath, "utf8"), stat(fullPath)]);
  const rel = path.relative(root, fullPath).split(path.sep).join("/");
  return {
    path: rel,
    title: path.basename(fullPath, path.extname(fullPath)),
    content,
    hash: createHash("sha256").update(content).digest("hex"),
    lineCount: content === "" ? 0 : content.split(/\r?\n/).length,
    wordCount: content.split(/\s+/).filter(Boolean).length,
    mtime: info.mtime,
  };
}
