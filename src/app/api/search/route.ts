import type { NextRequest } from "next/server";
import { currentVault } from "@/lib/current-vault";
import { poolFor } from "@/lib/db";
import { readSearchParams } from "@/lib/search/params";
import { HIGHLIGHT_END, HIGHLIGHT_START, search } from "@/lib/search/search";
import { cleanTag, notesWithTag } from "@/lib/search/tags";

// GET /api/search?q=...&mode=hybrid|keyword|semantic&tag=...&limit=10
// Snippet highlights come back as **bold** Markdown instead of control characters.
// GET /api/search?tag=space (no q) lists the whole notes with that tag instead of passages.
export async function GET(request: NextRequest) {
  const opts = readSearchParams((k) => request.nextUrl.searchParams.get(k));
  const tag = cleanTag(opts.tag);
  if (!opts.q.trim() && !tag) return Response.json({ error: "Missing q (or tag)" }, { status: 400 });
  const vault = await currentVault();
  if (!opts.q.trim()) {
    const notes = await notesWithTag(poolFor(vault), tag);
    return Response.json({ vault: vault.id, tag, notes });
  }
  const results = await search(poolFor(vault), opts.q, { mode: opts.mode, tag: opts.tag || undefined, limit: opts.limit });
  return Response.json({
    vault: vault.id,
    query: opts.q,
    mode: opts.mode,
    results: results.map((r) => ({
      ...r,
      snippet: r.snippet.replaceAll(HIGHLIGHT_START, "**").replaceAll(HIGHLIGHT_END, "**"),
    })),
  });
}
