// Imported first by scripts/mcp.ts. Over stdio, stdout carries only MCP
// messages, so any library that logs with console.log (the embedding model
// does) would corrupt the stream. Send all console output to stderr instead.
for (const method of ["log", "info", "debug", "warn"] as const) {
  console[method] = (...args: unknown[]) => console.error(...args);
}
