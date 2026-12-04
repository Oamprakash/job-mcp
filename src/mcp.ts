// A minimal MCP server over stdio: newline-delimited JSON-RPC on stdin/stdout, logs on stderr.
// Tools only. No dependencies, so the project runs with plain `node` (22.18+).

export type JsonSchema = Record<string, unknown>;

export interface ToolResult {
  text: string;
  isError?: boolean;
}

export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  readOnly: boolean;
  handler: (args: Record<string, unknown>) => Promise<ToolResult>;
}

/** Thrown by a tool for a problem the user or the model can fix; the message is shown as is. */
export class ToolError extends Error {}

export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

interface ServerInfo {
  name: string;
  title: string;
  version: string;
  instructions: string;
}

type Message = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };

export class McpServer {
  // Plain fields, not constructor parameter properties: Node's type stripping only supports erasable syntax.
  private readonly tools: Map<string, Tool>;
  private readonly info: ServerInfo;
  private readonly log: (msg: string, err?: unknown) => void;

  constructor(info: ServerInfo, tools: Tool[], log: (msg: string, err?: unknown) => void = (m, e) => console.error(m, e ?? "")) {
    this.info = info;
    this.log = log;
    this.tools = new Map(tools.map((t) => [t.name, t]));
    if (this.tools.size !== tools.length) throw new Error("Duplicate tool names");
  }

  /** Handles one incoming line. Returns the reply line, or null when there is nothing to send. */
  async handleLine(line: string): Promise<string | null> {
    if (!line.trim()) return null;
    let msg: Message;
    try {
      msg = JSON.parse(line);
    } catch {
      return reply(null, undefined, { code: -32700, message: "Parse error" });
    }
    if (!msg || typeof msg !== "object" || Array.isArray(msg) || msg.jsonrpc !== "2.0") {
      return reply(null, undefined, { code: -32600, message: "Invalid Request" });
    }
    // Responses to requests we never send, and notifications (no id): nothing to answer.
    if (typeof msg.method !== "string" || msg.id === undefined) return null;
    const id = msg.id;
    if (typeof id !== "string" && typeof id !== "number") return reply(null, undefined, { code: -32600, message: "Invalid id" });
    const params = (msg.params && typeof msg.params === "object" ? msg.params : {}) as Record<string, unknown>;

    switch (msg.method) {
      case "initialize": {
        const asked = params.protocolVersion;
        return reply(id, {
          protocolVersion: typeof asked === "string" && PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: this.info.name, title: this.info.title, version: this.info.version },
          instructions: this.info.instructions,
        });
      }
      case "ping":
        return reply(id, {});
      case "tools/list":
        return reply(id, {
          tools: [...this.tools.values()].map((t) => ({
            name: t.name,
            title: t.title,
            description: t.description,
            inputSchema: t.inputSchema,
            annotations: { title: t.title, readOnlyHint: t.readOnly, openWorldHint: true },
          })),
        });
      case "tools/call": {
        const tool = typeof params.name === "string" ? this.tools.get(params.name) : undefined;
        if (!tool) return reply(id, undefined, { code: -32602, message: `Unknown tool: ${String(params.name)}` });
        const args = params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
        let result: ToolResult;
        try {
          result = await tool.handler(args);
        } catch (e) {
          if (!(e instanceof ToolError)) this.log(`Tool ${tool.name} failed`, e);
          result = { text: e instanceof ToolError ? e.message : `Something went wrong: ${(e as Error)?.message ?? e}`, isError: true };
        }
        return reply(id, { content: [{ type: "text", text: result.text }], ...(result.isError ? { isError: true } : {}) });
      }
      default:
        return reply(id, undefined, { code: -32601, message: `Method not found: ${msg.method}` });
    }
  }

  /** Reads stdin line by line and writes replies to stdout. Requests are answered as they finish. */
  serveStdio(): void {
    let buffer = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk: string) => {
      buffer += chunk;
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        this.handleLine(line)
          .then((out) => {
            if (out) process.stdout.write(out + "\n");
          })
          .catch((e) => this.log("Unhandled error", e));
      }
    });
    process.stdin.on("end", () => process.exit(0));
  }
}

function reply(id: unknown, result?: unknown, error?: { code: number; message: string }): string {
  return JSON.stringify(error ? { jsonrpc: "2.0", id, error } : { jsonrpc: "2.0", id, result });
}

// ---- Argument helpers: wrong types read as missing ----

export const str = (v: unknown, max = 200): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;

export const int = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === "number" && Number.isInteger(v) ? Math.min(Math.max(v, min), max) : undefined;

export const bool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);

export const strList = (v: unknown, max = 20): string[] | undefined =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()).slice(0, max) : undefined;
