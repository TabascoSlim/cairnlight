// Integration test: real search on a throwaway database, with the stub provider
// standing in for the model. Skipped if Postgres isn't running.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, postgresIsUp } from "@/test/db";
import { ingestVault } from "../vault/ingest";
import { answerQuestion, type AnswerEvent } from "./answer";
import { REFUSAL } from "./citations";
import { ProviderError, createStubProvider, type Provider } from "./providers";

const up = await postgresIsUp();

const NOTES: Record<string, string> = {
  "The Speckled Band.md": [
    "# The Speckled Band",
    "",
    "## The solution",
    "Roylott trained a swamp adder to climb down the bell-pull. He is killed by his own snake. See [[Stoke Moran]].",
  ].join("\n"),
  "Stoke Moran.md": ["# Stoke Moran", "", "A crumbling grey manor in Surrey with a cheetah and a baboon in the grounds."].join("\n"),
  "Five Orange Pips.md": ["# Five Orange Pips", "", "Holmes posts five orange pips to Captain Calhoun."].join("\n"),
};

const run = async (pool: Pool, question: string, provider: Provider, limit?: number) => {
  const events: AnswerEvent[] = [];
  for await (const e of answerQuestion(pool, question, { provider, limit })) events.push(e);
  return events;
};
const doneOf = (events: AnswerEvent[]) => events.find((e) => e.type === "done") as Extract<AnswerEvent, { type: "done" }>;
const sourcesOf = (events: AnswerEvent[]) =>
  (events.find((e) => e.type === "sources") as Extract<AnswerEvent, { type: "sources" }>).sources;

describe.skipIf(!up)("answerQuestion (Postgres + stub model)", { timeout: 120_000 }, () => {
  let db: Awaited<ReturnType<typeof createTestDatabase>>;
  let root: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    root = await mkdtemp(path.join(tmpdir(), "cairnlight-answer-"));
    for (const [name, content] of Object.entries(NOTES)) await writeFile(path.join(root, name), content);
    await ingestVault(db.pool, root);
  });

  afterAll(async () => {
    await db?.drop();
    if (root) await rm(root, { recursive: true, force: true });
  });

  it("emits sources, then the streamed answer, then the checked result", async () => {
    const events = await run(db.pool, "How did Roylott die?", createStubProvider("His own snake killed him [1]."));
    expect(events[0].type).toBe("sources");
    expect(events.filter((e) => e.type === "delta").length).toBeGreaterThan(1);
    expect(events.at(-1)?.type).toBe("done");
    const sources = sourcesOf(events);
    expect(sources[0]).toMatchObject({ n: 1, title: "The Speckled Band", startLine: 3, endLine: 4 });
    expect(sources.map((s) => s.n)).toEqual(sources.map((_, i) => i + 1));
    expect(doneOf(events)).toMatchObject({
      answer: { text: "His own snake killed him [1].", cited: [1], invalid: [], refused: false },
      provider: { name: "stub", model: "stub" },
    });
  });

  it("sends the numbered passages and the question to the model", async () => {
    let seen = "";
    await run(
      db.pool,
      "How did Roylott die?",
      createStubProvider((req) => {
        seen = req.user;
        return "ok [1]";
      }),
    );
    expect(seen).toMatch(/^Passages:\n\n\[1\] The Speckled Band › The solution \(lines 3–4\)\nRoylott trained/);
    expect(seen.endsWith("Question: How did Roylott die?")).toBe(true);
  });

  it("strips citations to passages that weren't sent", async () => {
    const events = await run(db.pool, "How did Roylott die?", createStubProvider("Snake [1]. Cheetah [42]."));
    expect(doneOf(events).answer).toMatchObject({ text: "Snake [1]. Cheetah.", invalid: [42] });
  });

  it("passes a refusal through and marks it", async () => {
    const events = await run(db.pool, "What is the capital of France?", createStubProvider(REFUSAL));
    expect(doneOf(events).answer).toMatchObject({ refused: true, cited: [] });
  });

  it("adds a passage from a note the top result links to", async () => {
    const sources = sourcesOf(await run(db.pool, "How did Roylott die?", createStubProvider("x [1]"), 1));
    expect(sources).toHaveLength(2);
    expect(sources[1]).toMatchObject({ n: 2, title: "Stoke Moran", viaLink: "The Speckled Band" });
  });

  it("doesn't add a linked passage that's already in the list", async () => {
    const sources = sourcesOf(await run(db.pool, "Roylott snake Stoke Moran manor", createStubProvider("x [1]"), 8));
    expect(sources.filter((s) => s.title === "Stoke Moran")).toHaveLength(1);
  });

  it("rejects an empty or overlong question without calling the model", async () => {
    let called = false;
    const spy = createStubProvider(() => {
      called = true;
      return "";
    });
    for (const q of ["   ", "x".repeat(501)]) {
      const events = await run(db.pool, q, spy);
      expect(events).toEqual([{ type: "error", message: expect.stringMatching(/question/i) }]);
    }
    expect(called).toBe(false);
  });

  it("turns a provider failure into an error event with its message", async () => {
    const failing: Provider = {
      name: "stub",
      model: "broken",
      async *stream() {
        throw new ProviderError("Ollama isn't running.");
      },
    };
    const events = await run(db.pool, "How did Roylott die?", failing);
    expect(events.at(-1)).toEqual({ type: "error", message: "Ollama isn't running." });
  });

  it("refuses without calling the model when the vault is empty", async () => {
    const empty = await createTestDatabase();
    try {
      let called = false;
      const events = await run(
        empty.pool,
        "Anything?",
        createStubProvider(() => {
          called = true;
          return "made up";
        }),
      );
      expect(called).toBe(false);
      expect(doneOf(events).answer).toMatchObject({ text: REFUSAL, refused: true });
    } finally {
      await empty.drop();
    }
  });
});
