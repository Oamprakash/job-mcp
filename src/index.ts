#!/usr/bin/env node
// Personal job-search MCP server: run by your AI assistant (Claude Desktop, Claude Code, Cursor...) over stdio.
import { McpServer } from "./mcp.ts";
import { defaultDeps, tools } from "./tools.ts";

export const VERSION = "0.1.0";

const server = new McpServer(
  {
    name: "job-search",
    title: "Job search (free public sources)",
    version: VERSION,
    instructions:
      "Searches free public job sources for the user's personal job hunt. Start with search_jobs (use country and " +
      "location when the user names them); open promising results with get_job. Add target companies with " +
      "watch_company so their own career boards are checked too. Always give the user each job's link, and credit " +
      "the source when listing jobs.",
  },
  tools(defaultDeps()),
);
server.serveStdio();
console.error(`job-search MCP server ${VERSION} ready (stdio)`);
