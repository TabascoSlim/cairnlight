import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

export interface VaultFile {
  /** Relative to the vault root, always with forward slashes. */
  path: string;
  /** File name without ".md" — Obsidian's note name. */
  title: string;
  content: string;
  hash: string;
  lineCount: number;
  wordCount: number;
  mtime: Date;
}

// Folders Obsidian and git keep for themselves, plus the usual attachment folder.
const SKIP_DIRS = new Set([".obsidian", ".trash", ".git", "attachments"]);

/** Every .md file under `root`, depth-first, sorted by path. */
export async function listMarkdownFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith(".") && entry.isDirectory()) continue;
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) out.push(full);
    }
  }
  await walk(root);
  return out.sort();
}

export async function readVaultFile(root: string, fullPath: string): Promise<VaultFile> {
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
