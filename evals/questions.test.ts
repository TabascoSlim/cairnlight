// Guards the eval set against drifting from the vault. If a note is edited,
// renamed or deleted, these fail before the eval quietly measures the wrong thing.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseNote } from "@/lib/vault/parse";
import { listMarkdownFiles } from "@/lib/vault/read";

interface Question {
  id: string;
  category: "direct" | "linked" | "exact" | "none";
  question: string;
  expected_notes: string[];
  expected_answer: string;
  evidence?: { note: string; quote: string }[];
  absent_terms?: string[];
}

const file = JSON.parse(await readFile(path.join(process.cwd(), "evals/questions.json"), "utf8")) as {
  questions: Question[];
};
const questions = file.questions;
const root = path.join(process.cwd(), "sample-vault");
const notes = new Map<string, string>();
for (const f of await listMarkdownFiles(root)) notes.set(path.basename(f, ".md"), await readFile(f, "utf8"));
const allText = [...notes.values()].join("\n");

describe("evals/questions.json", () => {
  it("has the planned mix: 15 direct, 10 linked, 8 exact, 7 none", () => {
    const count = (c: string) => questions.filter((q) => q.category === c).length;
    expect([count("direct"), count("linked"), count("exact"), count("none")]).toEqual([15, 10, 8, 7]);
  });

  it("has unique ids and questions", () => {
    expect(new Set(questions.map((q) => q.id)).size).toBe(questions.length);
    expect(new Set(questions.map((q) => q.question.toLowerCase())).size).toBe(questions.length);
  });

  it.each(questions.filter((q) => q.category !== "none"))("$id: expected notes exist and evidence is quoted exactly", (q) => {
    expect(q.expected_notes.length).toBeGreaterThan(0);
    for (const title of q.expected_notes) expect(notes.has(title), title).toBe(true);
    expect(q.evidence?.length).toBeGreaterThan(0);
    for (const e of q.evidence ?? []) {
      expect(q.expected_notes, `${e.note} not in expected_notes`).toContain(e.note);
      expect(notes.get(e.note), `quote not found in ${e.note}`).toContain(e.quote);
    }
  });

  it.each(questions.filter((q) => q.category === "linked"))("$id: the first expected note links to the second", (q) => {
    const [from, to] = q.expected_notes;
    const targets = parseNote(notes.get(from)!).links.map((l) => l.target);
    expect(targets).toContain(to);
  });

  it.each(questions.filter((q) => q.category === "none"))("$id: no answer anywhere in the vault", (q) => {
    expect(q.expected_notes).toEqual([]);
    expect(q.absent_terms?.length).toBeGreaterThan(0);
    for (const term of q.absent_terms ?? []) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      expect(allText, `"${term}" appears in the vault`).not.toMatch(new RegExp(`\\b${escaped}\\b`, "i"));
    }
  });
});
