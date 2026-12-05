import type { NextRequest } from "next/server";
import { currentVault } from "@/lib/current-vault";
import { poolFor } from "@/lib/db";
import { MAX_QUESTION_CHARS, answerQuestion } from "@/lib/answer/answer";
import { MAX_HISTORY_ANSWER_CHARS, MAX_HISTORY_TURNS, parseHistory } from "@/lib/answer/followup";

// POST /api/answer  {"question": "...", "history": [{"question": "...", "answer": "..."}]}
// history is optional: the last few turns, so a follow-up can be rewritten to stand alone.
// Streams newline-delimited JSON events: rewritten (follow-ups only), sources, delta..., then done (or error).
// The model runs server-side; the browser never sees an API key.
export async function POST(request: NextRequest) {
  const raw = await request.text();
  const maxBody = 4 * (MAX_QUESTION_CHARS + MAX_HISTORY_TURNS * (MAX_QUESTION_CHARS + MAX_HISTORY_ANSWER_CHARS));
  if (raw.length > maxBody) return Response.json({ error: "Request too large" }, { status: 413 });

  let question: unknown;
  let historyRaw: unknown;
  try {
    ({ question, history: historyRaw } = JSON.parse(raw) as { question?: unknown; history?: unknown });
  } catch {
    return Response.json({ error: "Body must be JSON: {\"question\": \"...\"}" }, { status: 400 });
  }
  if (typeof question !== "string") {
    return Response.json({ error: "Missing \"question\"" }, { status: 400 });
  }
  const history = parseHistory(historyRaw);
  if (!history) {
    return Response.json({ error: "\"history\" must be a list of {\"question\", \"answer\"} strings" }, { status: 400 });
  }

  const vault = await currentVault();
  const pool = poolFor(vault);
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    async start(controller) {
      try {
        for await (const event of answerQuestion(pool, question, { signal: request.signal, history, style: vault.answerStyle })) {
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        }
      } catch (err) {
        if (!request.signal.aborted) {
          console.error("answer route failed", err);
          controller.enqueue(encoder.encode(JSON.stringify({ type: "error", message: "Something went wrong." }) + "\n"));
        }
      } finally {
        controller.close();
      }
    },
  });
  return new Response(body, {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" },
  });
}
