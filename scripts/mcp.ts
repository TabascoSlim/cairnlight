// Cairnlight's MCP server over stdio, for Claude Desktop and other MCP clients.
// Run with `npm run -s mcp` from the project folder; see the README for the
// Claude Desktop config. Reads one vault's database: the Sherlock Holmes sample
// vault by default, or another with CAIRNLIGHT_VAULT=lab-docs.
import "./mcp-stdout-guard";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createCairnlightServer, readOnlyPool } from "../src/lib/mcp/server";
import { databaseUrl } from "../src/lib/vaults";
import { VERSION } from "../src/lib/version";
import { vaultFromArgs } from "./vault-arg";

const vault = vaultFromArgs(process.argv.slice(2));
const pool = readOnlyPool(databaseUrl(vault));
const server = createCairnlightServer({ pool, version: VERSION, style: vault.answerStyle });

async function main() {
  await server.connect(new StdioServerTransport());
  console.error(`Cairnlight MCP server v${VERSION} ready on stdio (vault: ${vault.id})`);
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
