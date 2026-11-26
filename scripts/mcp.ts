// Cairnlight's MCP server over stdio, for Claude Desktop and other MCP clients.
// Run with `npm run -s mcp` from the project folder; see the README for the
// Claude Desktop config. Reads the database that `npm run ingest` filled.
import "./mcp-stdout-guard";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createCairnlightServer, readOnlyPool } from "../src/lib/mcp/server";
import { VERSION } from "../src/lib/version";

const pool = readOnlyPool(
  process.env.DATABASE_URL ?? "postgres://cairnlight:cairnlight@localhost:5433/cairnlight",
);
const server = createCairnlightServer({ pool, version: VERSION });

async function main() {
  await server.connect(new StdioServerTransport());
  console.error(`Cairnlight MCP server v${VERSION} ready on stdio`);
}

const shutdown = async () => {
  await server.close().catch(() => {});
  await pool.end().catch(() => {});
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.stdin.on("close", shutdown);

main().catch((err) => {
  console.error("Cairnlight MCP server failed to start:", err);
  process.exit(1);
});
