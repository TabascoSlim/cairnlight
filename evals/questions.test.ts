// Guards each vault's eval set against drifting from its notes. If a note is
// edited, renamed or deleted, these fail before the eval quietly measures the
// wrong thing.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { listMarkdownFiles } from "@/lib/import/files";
import { parseNote } from "@/lib/import/markdown/parse";
import { VAULTS } from "@/lib/vaults";
import type { EvalQuestion } from "@/lib/eval/run";

/** The planned mix per vault: direct, linked, exact, none, conflict. */
const MIX: Record<string, [number, number, number, number, number]> = {
  sherlock: [15, 10, 8, 8, 0],
  "lab-docs": [6, 2, 2, 5, 3],
  "speech-library": [5, 0, 2, 3, 0],
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mentions = (text: string, term: string) =>
  new RegExp(`(^|[^\\p{L}\\p{N}])${escape(term)}($|[^\\p{L}\\p{N}])`, "iu").test(text);

for (const vault of VAULTS) {
  const file = JSON.parse(await readFile(path.join(process.cwd(), vault.questions), "utf8")) as {
    vault: string;
    questions: EvalQuestion[];
  };
  const questions = file.questions;
  const notes = new Map<string, string>();
  for (const f of await listMarkdownFiles(path.join(process.cwd(), vault.folder))) {
    notes.set(path.basename(f, ".md"), await readFile(f, "utf8"));
  }
  const allText = [...notes.values()].join("\n");
  const of = (c: string) => questions.filter((q) => q.category === c);

  describe(`${vault.questions} (${vault.id})`, () => {
    it("names its vault folder", () => {
      expect([vault.folder, vault.id]).toContain(file.vault);
    });

    it("has the planned mix of categories", () => {
      const counts = ["direct", "linked", "exact", "none", "conflict"].map((c) => of(c).length);
      expect(counts).toEqual(MIX[vault.id]);
      expect(counts.reduce((a, b) => a + b, 0)).toBe(questions.length);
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

    it.each(of("linked"))("$id: the first expected note links to the second", (q) => {
      const [from, to] = q.expected_notes;
      const targets = parseNote(notes.get(from)!).links.map((l) => l.target);
      expect(targets).toContain(to);
    });

    it.each(of("none"))("$id: no answer anywhere in the vault", (q) => {
      expect(q.expected_notes).toEqual([]);
      expect(q.absent_terms?.length).toBeGreaterThan(0);
      for (const term of q.absent_terms ?? []) {
        expect(allText, `"${term}" appears in the vault`).not.toMatch(new RegExp(`\\b${escape(term)}\\b`, "i"));
      }
    });

    it.each(of("conflict"))("$id: a current note and a superseded note really disagree", (q) => {
      const [current, old] = q.expected_notes;
      expect(q.expected_notes).toHaveLength(2);
      expect(q.current_terms?.length).toBeGreaterThan(0);
      expect(q.stale_terms?.length).toBeGreaterThan(0);
      const currentNote = parseNote(notes.get(current)!);
      const oldNote = parseNote(notes.get(old)!);
      expect(currentNote.frontMatter.status, `${current} is marked superseded`).not.toBe("superseded");
      expect(oldNote.frontMatter.status, `${old} is not marked superseded`).toBe("superseded");
      for (const t of q.current_terms ?? []) {
        expect(mentions(notes.get(current)!, t), `"${t}" not in ${current}`).toBe(true);
        expect(mentions(notes.get(old)!, t), `"${t}" also in ${old}, so it can't tell them apart`).toBe(false);
      }
      for (const t of q.stale_terms ?? []) expect(mentions(notes.get(old)!, t), `"${t}" not in ${old}`).toBe(true);
    });
  });
}
