import type { NextRequest } from "next/server";
import { pool } from "@/lib/db";
import { readSearchParams } from "@/lib/search/params";
import { HIGHLIGHT_END, HIGHLIGHT_START, search } from "@/lib/search/search";

// GET /api/search?q=...&mode=hybrid|keyword|semantic&tag=...&limit=10
// Snippet highlights come back as **bold** Markdown instead of control characters.
export async function GET(request: NextRequest) {
  const opts = readSearchParams((k) => request.nextUrl.searchParams.get(k));
  if (!opts.q.trim()) return Response.json({ error: "Missing q" }, { status: 400 });
  const results = await search(pool, opts.q, { mode: opts.mode, tag: opts.tag || undefined, limit: opts.limit });
  return Response.json({
    query: opts.q,
    mode: opts.mode,
    results: results.map((r) => ({
      ...r,
      snippet: r.snippet.replaceAll(HIGHLIGHT_START, "**").replaceAll(HIGHLIGHT_END, "**"),
    })),
  });
}
