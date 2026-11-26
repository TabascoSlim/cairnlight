// The groundedness judge: a separate model call that checks each cited claim
// in an answer against the passages it cites, and grades the whole answer
// against the reference answer from the question set.
//
// The rubric is fixed and the output is JSON, so verdicts can be counted.
// A judge model can be wrong too; spot-check its verdicts by hand before
// trusting the score (each run stores them next to the answers).

import { REFUSAL, isRefusal } from "../answer/citations";
import type { Provider } from "../answer/providers";
import type { AnswerVerdict, ClaimVerdict, JudgeVerdict } from "./score";

export interface Claim {
  text: string;
  cites: number[];
}

/** Sentences of a checked answer that carry at least one [n] citation. */
export function splitClaims(answer: string): Claim[] {
  if (isRefusal(answer)) return [];
  // A sentence ends at . ! or ?, plus any citations written straight after it.
  const sentences = answer
    .trim()
    .split(/(?<=[.!?](?:\s?\[\d+\])*)\s+(?!\[\d)/)
    .map((s) => s.trim())
    .filter(Boolean);
  return sentences.flatMap((text) => {
    const cites = [...new Set([...text.matchAll(/(?<!\[)\[(\d+)\](?![(\]])/g)].map((m) => Number(m[1])))];
    return cites.length ? [{ text, cites }] : [];
  });
}

const SYSTEM = `You grade answers written from a person's notes. Be strict and literal.

For each numbered claim, decide whether the passages it cites support it:
- "supported": the cited passages state it, or it follows directly from them.
- "partial": some of it is stated, but it adds or changes a detail.
- "unsupported": the cited passages do not state it, even if it is true in general.
Judge only against the cited passages, never your own knowledge.

Then grade the whole answer against the reference answer:
- "correct": it gives the reference answer's key facts (wording may differ; extra correct detail is fine).
- "partial": it gives some of the key facts, or hedges.
- "wrong": it misses or contradicts the key facts, or says "${REFUSAL}"

Reply with JSON only, in this shape:
{"claims":[{"claim":1,"verdict":"supported"}],"answer":"correct"}`;

export function buildJudgePrompt(input: {
  question: string;
  expectedAnswer: string;
  answer: string;
  claims: Claim[];
  passages: Map<number, string>;
}): { system: string; user: string } {
  const claimBlocks = input.claims.map((c, i) => {
    const sources = c.cites.map((n) => `[${n}] ${input.passages.get(n) ?? "(passage missing)"}`);
    return [`Claim ${i + 1}: ${c.text}`, "Cited passages:", ...sources].join("\n");
  });
  const user = [
    `Question: ${input.question}`,
    `Reference answer: ${input.expectedAnswer}`,
    "",
    `Answer to grade: ${input.answer}`,
    "",
    claimBlocks.length ? claimBlocks.join("\n\n") : "Claims: none (the answer cites nothing).",
  ].join("\n");
  return { system: SYSTEM, user };
}

const CLAIM_VERDICTS: ClaimVerdict[] = ["supported", "partial", "unsupported"];
const ANSWER_VERDICTS: AnswerVerdict[] = ["correct", "partial", "wrong"];

/** Reads the judge's JSON. Throws with a reason if it's missing, malformed or incomplete. */
export function parseVerdict(text: string, claimCount: number): JudgeVerdict {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end < start) throw new Error("judge reply has no JSON object");
  let raw: { claims?: { claim?: number; verdict?: string }[]; answer?: string };
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new Error("judge reply is not valid JSON");
  }

  const answer = String(raw.answer ?? "").toLowerCase() as AnswerVerdict;
  if (!ANSWER_VERDICTS.includes(answer)) throw new Error(`unknown answer verdict "${raw.answer}"`);

  const byClaim = new Map<number, ClaimVerdict>();
  for (const c of raw.claims ?? []) {
    const verdict = String(c.verdict ?? "").toLowerCase() as ClaimVerdict;
    if (!CLAIM_VERDICTS.includes(verdict)) throw new Error(`unknown claim verdict "${c.verdict}"`);
    if (typeof c.claim === "number") byClaim.set(c.claim, verdict);
  }
  const claims: ClaimVerdict[] = [];
  for (let i = 1; i <= claimCount; i++) {
    const v = byClaim.get(i);
    if (!v) throw new Error(`judge gave no verdict for claim ${i}`);
    claims.push(v);
  }
  return { claims, answer };
}

/** Asks the judge model, with one retry if its reply can't be read. */
export async function judgeAnswer(
  provider: Provider,
  input: { question: string; expectedAnswer: string; answer: string; passages: Map<number, string> },
): Promise<JudgeVerdict | { error: string }> {
  const claims = splitClaims(input.answer);
  const { system, user } = buildJudgePrompt({ ...input, claims });
  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    let reply = "";
    for await (const piece of provider.stream({ system, user, json: true })) reply += piece;
    try {
      return parseVerdict(reply, claims.length);
    } catch (err) {
      lastError = (err as Error).message;
    }
  }
  return { error: lastError };
}
