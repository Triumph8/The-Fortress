/* A small MCP server on 127.0.0.1 (Streamable HTTP, 2025-06-18) standing in for a real one, such
   as REA's. It checks what a strict server checks (Accept header, session id, protocol version)
   and can answer with JSON or with a stream, forget its session, or misbehave on request. */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface StubTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: Record<string, unknown>;
  /* What tools/call returns for it. */
  answer?: (args: Record<string, unknown>) => { content: unknown[]; isError?: boolean; structuredContent?: unknown };
}

export interface StubMcpOptions {
  tools?: StubTool[];
  stream?: boolean; // answer requests as event streams
  pageSize?: number; // tools/list pages
  protocolVersion?: string;
}

export async function startMcpStub(opts: StubMcpOptions = {}) {
  const log: { method: string; headers: IncomingMessage["headers"]; body: Record<string, unknown> | null }[] = [];
  let session = "s-1";
  const tools = opts.tools ?? [];
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    let raw = "";
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) as Record<string, unknown> : null;
    log.push({ method: String(body?.method ?? req.method), headers: req.headers, body });
    const accept = String(req.headers.accept ?? "");
    if (!accept.includes("application/json") || !accept.includes("text/event-stream")) return res.writeHead(406).end("Not Acceptable");
    if (!body) return res.writeHead(400).end();

    const method = String(body.method);
    if (method !== "initialize") {
      if (req.headers["mcp-session-id"] !== session) return res.writeHead(404).end("Session not found");
      if (req.headers["mcp-protocol-version"] !== (opts.protocolVersion ?? "2025-06-18")) return res.writeHead(400).end("Bad protocol version");
    }
    if (!("id" in body)) return res.writeHead(202).end(); // a notification

    const reply = (result: unknown) => {
      const message = { jsonrpc: "2.0", id: body.id, result };
      const headers: Record<string, string> = method === "initialize" ? { "mcp-session-id": session } : {};
      if (opts.stream) {
        res.writeHead(200, { ...headers, "content-type": "text/event-stream" });
        // A notification first, as servers may send progress before the answer.
        res.write(`data: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/message", params: { level: "info", data: "working" } })}\n\n`);
        res.write(`event: message\ndata: ${JSON.stringify(message)}\n\n`);
        return res.end();
      }
      res.writeHead(200, { ...headers, "content-type": "application/json" });
      res.end(JSON.stringify(message));
    };
    const params = (body.params ?? {}) as Record<string, unknown>;
    if (method === "initialize") {
      return reply({
        protocolVersion: opts.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "stub-mcp", version: "1.0.0" },
      });
    }
    if (method === "tools/list") {
      const size = opts.pageSize ?? tools.length;
      const start = Number(params.cursor ?? 0);
      const page = tools.slice(start, start + size).map(({ answer: _a, ...t }) => ({ inputSchema: { type: "object", properties: {} }, ...t }));
      return reply({ tools: page, ...(start + size < tools.length ? { nextCursor: String(start + size) } : {}) });
    }
    if (method === "tools/call") {
      const tool = tools.find((t) => t.name === params.name);
      if (!tool) {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, error: { code: -32602, message: `Unknown tool: ${String(params.name)}` } }));
      }
      return reply(tool.answer?.((params.arguments ?? {}) as Record<string, unknown>) ?? { content: [{ type: "text", text: "ok" }] });
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "Method not found" } }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return {
    endpoint: `http://127.0.0.1:${port}/mcp`,
    log,
    /* The server forgets the session, as after a restart. */
    expireSession: () => { session = `s-${Number(session.slice(2)) + 1}`; },
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}
