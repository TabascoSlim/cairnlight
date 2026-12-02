import type { NextRequest } from "next/server";
import { currentVault } from "@/lib/current-vault";
import { poolFor } from "@/lib/db";
import { getNote } from "@/lib/notes";

// GET /api/notes/12 → { id, title, path, content, tags, aliases }. Used by the citation side panel.
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/notes/[id]">) {
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) return Response.json({ error: "Bad id" }, { status: 400 });
  const note = await getNote(id, poolFor(await currentVault()));
  if (!note) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(note);
}
