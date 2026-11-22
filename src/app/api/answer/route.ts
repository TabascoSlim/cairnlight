import type { NextRequest } from "next/server";
import { pool } from "@/lib/db";
import { MAX_QUESTION_CHARS, answerQuestion } from "@/lib/answer/answer";

// POST /api/answer  {"question": "..."}
// Streams newline-delimited JSON events: sources, delta..., then done (or error).
// The model runs server-side; the browser never sees an API key.
export async function POST(request: NextRequest) {
  const raw = await request.text();
  if (raw.length > 4 * MAX_QUESTION_CHARS) return Response.json({ error: "Request too large" }, { status: 413 });

  let question: unknown;
  try {
    question = (JSON.parse(raw) as { question?: unknown }).question;
  } catch {
    return Response.json({ error: "Body must be JSON: {\"question\": \"...\"}" }, { status: 400 });
  }
  if (typeof question !== "string") {
    return Response.json({ error: "Missing \"question\"" }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const body = new ReadableStream({
    async start(controller) {
      try {
        for await (const event of answerQuestion(pool, question, { signal: request.signal })) {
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
