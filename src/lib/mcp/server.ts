// Cairnlight as an MCP server: four read-only tools over the indexed vault,
// for Claude Desktop or any other MCP client.
//
// Guardrails:
// - Read-only. The tools only run SELECTs, and the server's database
//   connection is opened with default_transaction_read_only=on, so even a
//   bug couldn't write. Nothing here touches the file system.
// - One vault: the tools see only what `npm run ingest` loaded.
// - Size limits: inputs are length-checked, results are capped at
//   MAX_RESULT_CHARS and say when they were cut.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { Pool } from "pg";
import { z } from "zod";
import { MAX_QUESTION_CHARS, answerQuestion } from "../answer/answer";
import { selectProvider, type Provider } from "../answer/providers";
import type { AnswerStyle } from "../answer/prompt";
import { findNoteByName, getBacklinks, getOutgoingLinks, similarNoteTitles, type Note } from "../notes";
import { HIGHLIGHT_END, HIGHLIGHT_START, search } from "../search/search";

export const MAX_RESULT_CHARS = 20_000;
const MAX_SEARCH_RESULTS = 20;

/** A connection pool that Postgres itself keeps read-only. */
export function readOnlyPool(connectionString: string): Pool {
  return new Pool({ connectionString, max: 3, options: "-c default_transaction_read_only=on" });
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const text = (t: string, isError = false): CallToolResult => ({
  content: [{ type: "text", text: cap(t) }],
  ...(isError && { isError: true }),
});

function cap(t: string): string {
  if (t.length <= MAX_RESULT_CHARS) return t;
  return `${t.slice(0, MAX_RESULT_CHARS)}\n\n[Result cut at ${MAX_RESULT_CHARS} of ${t.length} characters.]`;
}

const trail = (title: string, headingPath: string[]) =>
  (headingPath[0] === title ? headingPath : [title, ...headingPath]).join(" › ");

export function createCairnlightServer(opts: {
  pool: Pool;
  version: string;
  provider?: () => Provider;
  /** The vault's extra answer rules, if it has any. */
  style?: AnswerStyle;
}): McpServer {
  const { pool } = opts;
  const provider = opts.provider ?? (() => selectProvider());
  const server = new McpServer(
    { name: "cairnlight", version: opts.version },
    {
      instructions:
        "Cairnlight searches the user's Obsidian notes. Use search_notes to find passages, get_note to read a whole " +
        "note, list_backlinks to see which notes mention one, and ask_vault for a cited answer written from the notes. " +
        "Note titles are file names without .md. Everything is read-only.",
    },
  );

  async function noteOrHint(name: string): Promise<Note | CallToolResult> {
    const note = await findNoteByName(name, pool);
    if (note) return note;
    const similar = await similarNoteTitles(name, 5, pool);
    const hint = similar.length ? ` Did you mean: ${similar.join(", ")}?` : "";
    return text(`No note named "${name}".${hint}`, true);
  }
  const isNote = (x: Note | CallToolResult): x is Note => "content" in x && typeof x.content === "string";

  const guard =
    <A>(fn: (args: A) => Promise<CallToolResult>) =>
    async (args: A): Promise<CallToolResult> => {
      try {
        return await fn(args);
      } catch (err) {
        console.error("cairnlight mcp: tool failed", err);
        return text(`Cairnlight failed: ${(err as Error).message || "unknown error"}`, true);
      }
    };

  server.registerTool(
    "search_notes",
    {
      title: "Search notes",
      description:
        "Hybrid keyword and meaning search over the user's notes. Returns the best-matching passages, each with its " +
        "note title, section and line range, and a snippet with matched words in **bold**.",
      inputSchema: {
        query: z.string().min(1).max(500).describe("What to look for: words, a name, or a question."),
        tag: z.string().max(100).optional().describe('Only notes with this tag or a tag nested under it, e.g. "project".'),
        limit: z.number().int().min(1).max(MAX_SEARCH_RESULTS).optional().describe("How many passages (default 8)."),
      },
      outputSchema: {
        results: z.array(
          z.object({
            title: z.string(),
            path: z.string(),
            headingPath: z.array(z.string()),
            startLine: z.number(),
            endLine: z.number(),
            snippet: z.string(),
          }),
        ),
      },
      annotations: READ_ONLY,
    },
    guard(async ({ query, tag, limit }) => {
      const found = await search(pool, query, { tag, limit: limit ?? 8 });
      const results = found.map((r) => ({
        title: r.title,
        path: r.path,
        headingPath: r.headingPath,
        startLine: r.startLine,
        endLine: r.endLine,
        snippet: r.snippet.replaceAll(HIGHLIGHT_START, "**").replaceAll(HIGHLIGHT_END, "**"),
      }));
      const body = results.length
        ? results
            .map((r, i) => `${i + 1}. ${trail(r.title, r.headingPath)} (lines ${r.startLine}–${r.endLine})\n   ${r.snippet}`)
            .join("\n\n")
        : `No passages match "${query}"${tag ? ` in notes tagged ${tag}` : ""}.`;
      return { ...text(body), structuredContent: { results } };
    }),
  );

  server.registerTool(
    "get_note",
    {
      title: "Read a note",
      description:
        "The full text of one note, with line numbers, its tags, aliases and the notes it links to. Find it by title " +
        "(the file name without .md), path, or alias; case doesn't matter.",
      inputSchema: { title: z.string().min(1).max(300).describe('Note title, path or alias, e.g. "Irene Adler".') },
      annotations: READ_ONLY,
    },
    guard(async ({ title }) => {
      const found = await noteOrHint(title);
      if (!isNote(found)) return found;
      const links = await getOutgoingLinks(found.id, pool);
      const resolved = [...new Set(links.flatMap((l) => (l.targetTitle ? [l.targetTitle] : [])))];
      const attachments = [...new Set(links.filter((l) => l.attachment).map((l) => l.target))];
      const missing = [...new Set(links.filter((l) => !l.targetNoteId && !l.attachment).map((l) => l.target))];
      const lines = found.content.split(/\r?\n/);
      const width = String(lines.length).length;
      const header = [
        `# ${found.title}`,
        `Path: ${found.path}`,
        found.tags.length ? `Tags: ${found.tags.join(", ")}` : null,
        found.aliases.length ? `Aliases: ${found.aliases.join(", ")}` : null,
        resolved.length ? `Links to: ${resolved.join(", ")}` : null,
        missing.length ? `Links to notes that don't exist yet: ${missing.join(", ")}` : null,
        attachments.length ? `Attachments (not searchable): ${attachments.join(", ")}` : null,
      ].filter(Boolean);
      const body = lines.map((l, i) => `${String(i + 1).padStart(width)} | ${l}`).join("\n");
      return text(`${header.join("\n")}\n\n${body}`);
    }),
  );

  server.registerTool(
    "list_backlinks",
    {
      title: "List backlinks",
      description: "The notes that link to a given note, with the line of each mention for context.",
      inputSchema: { title: z.string().min(1).max(300).describe("Note title, path or alias.") },
      annotations: READ_ONLY,
    },
    guard(async ({ title }) => {
      const found = await noteOrHint(title);
      if (!isNote(found)) return found;
      const backlinks = await getBacklinks(found.id, pool);
      if (backlinks.length === 0) return text(`No notes link to ${found.title}.`);
      const count = backlinks.length === 1 ? "1 note links" : `${backlinks.length} notes link`;
      const lines = backlinks.flatMap((b) => b.mentions.map((m) => `- ${b.title} (line ${m.line}): ${m.text}`));
      return text(`${count} to ${found.title}:\n${lines.join("\n")}`);
    }),
  );

  server.registerTool(
    "ask_vault",
    {
      title: "Ask the notes",
      description:
        "Cairnlight's own answer to a question, written only from the user's notes, with [n] citations and the " +
        `passages they point to. Says "I don't know based on your notes." when the notes don't hold the answer. ` +
        "Slower than search_notes (it calls a language model).",
      inputSchema: { question: z.string().min(1).max(MAX_QUESTION_CHARS).describe("A question about the notes.") },
      annotations: READ_ONLY,
    },
    guard(async ({ question }) => {
      let sources: { n: number; title: string; headingPath: string[]; startLine: number; endLine: number }[] = [];
      for await (const event of answerQuestion(pool, question, { provider: provider(), style: opts.style })) {
        if (event.type === "sources") sources = event.sources;
        if (event.type === "error") return text(event.message, true);
        if (event.type === "done") {
          const cited = sources.filter((s) => event.answer.cited.includes(s.n));
          const list = cited.map((s) => `[${s.n}] ${trail(s.title, s.headingPath)} (lines ${s.startLine}–${s.endLine})`);
          return text(list.length ? `${event.answer.text}\n\nSources:\n${list.join("\n")}` : event.answer.text);
        }
      }
      return text("No answer was produced.", true);
    }),
  );

  return server;
}
