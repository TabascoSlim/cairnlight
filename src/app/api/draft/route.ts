import type { NextRequest } from "next/server";
import { currentVault } from "@/lib/current-vault";
import { poolFor } from "@/lib/db";
import { DRAFT_VAULT, MAX_TOPIC_CHARS, draftInVoice, validateDraftRequest } from "@/lib/draft/draft";

// POST /api/draft  {"speaker": "obama", "topic": "..."}
// Streams newline-delimited JSON events: speeches, delta..., then done (or error).
// The model runs server-side; the browser never sees an API key.
export async function POST(request: NextRequest) {
  const raw = await request.text();
  if (raw.length > 4 * MAX_TOPIC_CHARS + 200) return Response.json({ error: "Request too large" }, { status: 413 });

  let speaker: unknown;
  let topic: unknown;
  try {
    ({ speaker, topic } = JSON.parse(raw) as { speaker?: unknown; topic?: unknown });
  } catch {
    return Response.json({ error: "Body must be JSON: {\"speaker\": \"...\", \"topic\": \"...\"}" }, { status: 400 });
  }
  const invalid = validateDraftRequest(speaker, topic);
  if (invalid) return Response.json({ error: invalid }, { status: 400 });

  const vault = await currentVault();
  if (vault.id !== DRAFT_VAULT) {
    return Response.json({ error: "Drafting works on the Speech library vault. Switch vaults at the top right." }, { status: 400 });
  }

  const pool = poolFor(vault);
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    async start(controller) {
      try {
        for await (const event of draftInVoice(pool, speaker as string, topic as string, { signal: request.signal })) {
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        }
      } catch (err) {
        if (!request.signal.aborted) {
          console.error("draft route failed", err);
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
