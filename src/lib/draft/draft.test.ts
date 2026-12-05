import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, postgresIsUp } from "@/test/db";
import { ProviderError, createStubProvider, type AnswerRequest, type Provider } from "../answer/providers";
import { ingestVault } from "../vault/ingest";
import {
  buildDraftPrompt,
  draftInVoice,
  findCopying,
  quotesNotInPassages,
  sentencesWithoutCitation,
  tagsNamedIn,
  validateDraftRequest,
  type DraftEvent,
  type DraftPassage,
} from "./draft";

const passage = (n: number, text: string, extra: Partial<DraftPassage> = {}): DraftPassage => ({
  n,
  chunkId: n,
  noteId: n,
  title: "1962-09-12_kennedy_rice-university-space-effort",
  headingPath: ["Address at Rice University"],
  startLine: 15,
  endLine: 20,
  text,
  role: "opening",
  ...extra,
});

describe("draft checks", () => {
  it("validates the speaker and topic", () => {
    expect(validateDraftRequest("obama", "clean energy")).toBeNull();
    expect(validateDraftRequest("reagan", "clean energy")).toMatch(/Pick a speaker/);
    expect(validateDraftRequest("obama", "x")).toMatch(/3–200/);
    expect(validateDraftRequest("obama", "x".repeat(201))).toMatch(/3–200/);
    expect(validateDraftRequest(undefined, 5)).not.toBeNull();
    expect(validateDraftRequest("constructor", "clean energy")).toMatch(/Pick a speaker/);
    expect(validateDraftRequest("__proto__", "clean energy")).toMatch(/Pick a speaker/);
  });

  it("finds topic tags named in the topic", () => {
    expect(tagsNamedIn("Health care costs and jobs", ["health-care", "economy", "space"])).toEqual(["health-care"]);
    expect(tagsNamedIn("war and peace in our time", ["war-and-peace"])).toEqual(["war-and-peace"]);
    expect(tagsNamedIn("spacecraft", ["space"])).toEqual([]);
  });

  it("flags 8 or more words in a row copied from a passage", () => {
    const p = [passage(1, "We choose to go to the moon in this decade and do the other things.")];
    expect(findCopying("Today we choose to go to the moon in this decade again [1].", p)).toEqual({
      words: 10,
      text: "we choose to go to the moon in this decade",
      passage: 1,
    });
    expect(findCopying("We choose to go to Mars because it is hard [1].", p)).toBeNull();
  });

  it("treats curly and straight apostrophes as the same", () => {
    const p = [passage(1, "We’ve come too far to turn back now, and we won’t stop until the work is done.")];
    expect(findCopying("We've come too far to turn back now, and we won't stop [1].", p)?.words).toBe(12);
    expect(quotesNotInPassages('He said, "we won\'t stop until the work is done" [1].', p)).toEqual([]);
  });

  it("lists sentences with no citation, counting a citation after the full stop", () => {
    expect(sentencesWithoutCitation("My fellow Americans, tonight we gather. We see change [1]. Will we invest?")).toEqual([
      "My fellow Americans, tonight we gather.",
      "Will we invest?",
    ]);
    expect(sentencesWithoutCitation("First thing. [1] Second thing [2][3].")).toEqual([]);
    expect(sentencesWithoutCitation("We rebuild [DETAIL: city name] together [2].")).toEqual([]);
    expect(sentencesWithoutCitation("Mr. Smith and Dr. Jones agreed [1]. John F. Kennedy spoke [2]. The U.S. Senate voted [3].")).toEqual([]);
    expect(sentencesWithoutCitation("We owe it to the people of the U.S. [1] Next we act.")).toEqual(["Next we act."]);
  });

  it("flags quotations that aren't in any passage", () => {
    const p = [passage(1, "We choose to go to the moon in this decade.")];
    expect(quotesNotInPassages('As a poet said, "the universe is stranger than we think" [1].', p)).toEqual([
      "the universe is stranger than we think",
    ]);
    expect(quotesNotInPassages("I said, “We choose to go to the moon” [1].", p)).toEqual([]);
    expect(quotesNotInPassages('We call it "the frontier" [1].', p)).toEqual([]);
  });

  it("builds a prompt with who said each passage, its role, and the topic last", () => {
    const { system, user } = buildDraftPrompt("kennedy", " a mission to Mars ", [
      passage(1, "# Address at Rice University\nPresident Pitzer, Mr. Vice President."),
      passage(2, "We choose to go to the moon.", { role: "on-topic" }),
    ]);
    expect(system).toMatch(/Do not quote anyone/);
    expect(system).toMatch(/Do not invent facts/);
    expect(user).toContain("Speaker: John F. Kennedy");
    expect(user).toContain("[1] John F. Kennedy, September 12, 1962: Address at Rice University (how the speech opens)\nPresident Pitzer");
    expect(user).toContain("(on this topic)\nWe choose");
    expect(user).not.toContain("# Address");
    expect(user).toMatch(/Topic of the new speech: a mission to Mars\n\nWrite the opening paragraph now/);
  });
});

const up = await postgresIsUp();

const speech = (title: string, speaker: string, topics: string[], body: string[]) =>
  [
    "---",
    `title: "${title}"`,
    `speaker: ${speaker}`,
    `topics: [${topics.join(", ")}]`,
    "tone: hopeful",
    "event_type: remarks",
    "---",
    "",
    `# ${title}`,
    "",
    ...body.flatMap((p) => [p, ""]),
  ].join("\n");

const SPEECHES: Record<string, string> = {
  "1962-09-12_kennedy_rice.md": speech("Address at Rice", "John F. Kennedy", ["space"], [
    "President Pitzer, Mr. Vice President, Governor, ladies and gentlemen.",
    "We choose to go to the moon in this decade, not because it is easy, but because it is hard.",
  ]),
  "1961-05-25_kennedy_needs.md": speech("Urgent National Needs", "John F. Kennedy", ["space", "economy"], [
    "Mr. Speaker, Mr. Vice President, members of the Congress.",
    "This nation should commit itself to landing a man on the moon and returning him safely to the earth.",
  ]),
  "1962-01-11_kennedy_union.md": speech("State of the Union", "John F. Kennedy", ["economy"], [
    "Mr. Vice President, my old colleagues in the Congress.",
    "Our economy is growing, and unemployment is falling across the country.",
  ]),
  "1961-01-20_kennedy_inaugural.md": speech("Inaugural Address", "John F. Kennedy", ["democracy"], [
    "We observe today not a victory of party but a celebration of freedom.",
  ]),
  "2010-04-15_obama_ksc.md": speech("Remarks at Kennedy Space Center", "Barack Obama", ["space"], [
    "Thank you, everybody. Space exploration is not a luxury.",
  ]),
};

const collect = async (pool: Pool, speaker: string, topic: string, provider: Provider) => {
  const events: DraftEvent[] = [];
  for await (const e of draftInVoice(pool, speaker, topic, { provider })) events.push(e);
  return events;
};

describe.skipIf(!up)("draftInVoice (Postgres + stub model)", { timeout: 120_000 }, () => {
  let db: Awaited<ReturnType<typeof createTestDatabase>>;
  let root: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    root = await mkdtemp(path.join(tmpdir(), "cairnlight-draft-"));
    for (const [name, content] of Object.entries(SPEECHES)) await writeFile(path.join(root, name), content);
    await ingestVault(db.pool, root);
  });

  afterAll(async () => {
    await db?.drop();
    if (root) await rm(root, { recursive: true, force: true });
  });

  it("picks the speaker's 3 closest speeches, with each one's opening and on-topic passage", async () => {
    let seen: AnswerRequest | undefined;
    const provider = createStubProvider((req) => {
      seen = req;
      return "My fellow Americans, we will go to Mars [2]. It will be hard [1][9].";
    });
    const events = await collect(db.pool, "kennedy", "a mission to the moon and space", provider);
    const found = events.find((e) => e.type === "speeches") as Extract<DraftEvent, { type: "speeches" }>;
    expect(found.speeches).toHaveLength(3);
    expect(found.speeches.every((s) => s.byline.startsWith("John F. Kennedy"))).toBe(true);
    expect(found.speeches.map((s) => s.title)).not.toContain("2010-04-15_obama_ksc");
    expect(found.speeches.slice(0, 2).map((s) => s.title).sort()).toEqual(["1961-05-25_kennedy_needs", "1962-09-12_kennedy_rice"]);
    expect(found.speeches[0].matchedTags).toEqual(["space"]);
    // Each speech gives its opening; short speeches are one passage, so opening and on-topic can be the same.
    expect(found.sources.map((s) => s.n)).toEqual(found.sources.map((_, i) => i + 1));
    expect(new Set(found.sources.map((s) => s.noteId)).size).toBe(3);
    expect(seen?.user).toContain("Speaker: John F. Kennedy");

    const done = events.find((e) => e.type === "done") as Extract<DraftEvent, { type: "done" }>;
    expect(done.draft.cited).toEqual([2, 1]);
    expect(done.draft.invalid).toEqual([9]);
    expect(done.uncitedSentences).toEqual([]);
    expect(done.copied).toBeNull();
  });

  it("returns fewer speeches when the speaker has fewer", async () => {
    const events = await collect(db.pool, "obama", "space", createStubProvider("We go on [1]."));
    const found = events.find((e) => e.type === "speeches") as Extract<DraftEvent, { type: "speeches" }>;
    expect(found.speeches.map((s) => s.title)).toEqual(["2010-04-15_obama_ksc"]);
  });

  it("explains when the speaker has no speeches loaded", async () => {
    const events = await collect(db.pool, "truman", "the economy", createStubProvider("unused"));
    expect(events.at(-1)).toEqual({ type: "error", message: expect.stringMatching(/No speeches by Harry S. Truman/) });
  });

  it("passes on a model error the user can act on, after showing the speeches", async () => {
    const down: Provider = {
      name: "ollama",
      model: "llama3.1:8b",
      async *stream() {
        throw new ProviderError("Can't reach Ollama at http://localhost:11434. Start it with: ollama serve");
      },
    };
    const events = await collect(db.pool, "kennedy", "the moon", down);
    expect(events[0].type).toBe("speeches");
    expect(events.at(-1)).toEqual({ type: "error", message: expect.stringMatching(/ollama serve/) });
  });

  it("hides internal errors and stops quietly when the request is cancelled", async () => {
    const broken: Provider = {
      name: "ollama",
      model: "llama3.1:8b",
      async *stream() {
        yield "My fellow";
        throw new Error("socket hang up at 10.0.0.1");
      },
    };
    const events = await collect(db.pool, "kennedy", "the moon", broken);
    expect(events.at(-1)).toEqual({ type: "error", message: "The model failed while writing the draft." });

    const controller = new AbortController();
    const cancelled: Provider = {
      ...broken,
      async *stream() {
        yield "My fellow";
        controller.abort();
        throw new Error("aborted");
      },
    };
    const seen: DraftEvent[] = [];
    for await (const e of draftInVoice(db.pool, "kennedy", "the moon", { provider: cancelled, signal: controller.signal })) seen.push(e);
    expect(seen.map((e) => e.type)).toEqual(["speeches", "delta"]);
  });

  it("rejects a bad request before searching", async () => {
    const events = await collect(db.pool, "reagan", "the economy", createStubProvider("unused"));
    expect(events).toEqual([{ type: "error", message: expect.stringMatching(/Pick a speaker/) }]);
  });
});
