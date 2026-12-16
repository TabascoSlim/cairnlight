import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listMarkdownFiles, listSourceFiles, readSourceFile } from "./files";

let root: string;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "cairnlight-read-"));
  await mkdir(path.join(root, ".obsidian"));
  await mkdir(path.join(root, "attachments"));
  await mkdir(path.join(root, "People"));
  await writeFile(path.join(root, "Home.md"), "# Home\n\nSee [[Ada]].\n");
  await writeFile(path.join(root, "People", "Ada.md"), "Ada Lovelace");
  await writeFile(path.join(root, ".obsidian", "workspace.md"), "settings");
  await writeFile(path.join(root, "attachments", "scan.md"), "skip me");
  await writeFile(path.join(root, "photo.png"), "");
  await writeFile(path.join(root, "People", "Notes.TXT"), "plain text");
});

afterAll(() => rm(root, { recursive: true, force: true }));

describe("listMarkdownFiles", () => {
  it("finds .md files and skips .obsidian, attachments and non-Markdown", async () => {
    const files = await listMarkdownFiles(root);
    expect(files.map((f) => path.relative(root, f))).toEqual(["Home.md", path.join("People", "Ada.md")]);
  });
});

describe("listSourceFiles", () => {
  it("finds every listed extension, case-insensitively", async () => {
    const files = await listSourceFiles(root, [".md", ".txt"]);
    expect(files.map((f) => path.relative(root, f))).toEqual([
      "Home.md",
      path.join("People", "Ada.md"),
      path.join("People", "Notes.TXT"),
    ]);
  });
});

describe("readSourceFile", () => {
  it("uses the file name as the title and a forward-slash relative path", async () => {
    const f = await readSourceFile(root, path.join(root, "People", "Ada.md"));
    expect(f.title).toBe("Ada");
    expect(f.path).toBe("People/Ada.md");
    expect(f.wordCount).toBe(2);
    expect(f.lineCount).toBe(1);
  });

  it("gives the same hash for the same content", async () => {
    const a = await readSourceFile(root, path.join(root, "Home.md"));
    const b = await readSourceFile(root, path.join(root, "Home.md"));
    expect(a.hash).toBe(b.hash);
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
  });
});
