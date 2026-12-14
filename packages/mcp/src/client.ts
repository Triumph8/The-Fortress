/* A minimal MCP client over the Streamable HTTP transport (MCP 2025-06-18): JSON-RPC requests
   POSTed to one endpoint, answered with JSON or a stream of server-sent events. Only what the
   Fortress needs: initialize, tools/list and tools/call. Every request goes through the Egress
   gateway, so the network switches, the audit log and "no redirects" apply. It never answers
   requests from the server (sampling, elicitation, roots): it does not offer those capabilities. */

import type { CancelSignal, Egress, EgressFailure, McpToolInfo } from "@fortress/core";

export const MCP_PROTOCOL_VERSION = "2025-06-18";
/* Versions this client can talk; the server picks one in its initialize answer. */
const KNOWN_VERSIONS = ["2025-06-18", "2025-03-26"];
const MAX_PAGES = 10;

export class McpError extends Error {
  constructor(message: string, readonly kind: "network" | "protocol" | "server" | "cancelled" = "protocol") {
    super(message);
  }
}

export interface McpCallResult {
  isError: boolean;
  /* The result as text: text content joined, other content described, or structured content as JSON. */
  text: string;
}

export interface McpServerInfo {
  name: string;
  version: string;
  protocolVersion: string;
  instructions?: string;
}

interface RpcAnswer {
  result?: unknown;
  error?: { code?: number; message?: string };
}

export class McpClient {
  private session: string | null = null;
  private version: string | null = null;
  private nextId = 1;
  private connecting: Promise<McpServerInfo> | null = null;

  constructor(
    private readonly egress: Egress,
    readonly endpoint: string,
    private readonly client: { name: string; version: string },
    private readonly timeoutMs = 30_000,
  ) {}

  /* Initializes once; later calls reuse the session. */
  connect(signal?: CancelSignal): Promise<McpServerInfo> {
    this.connecting ??= this.initialize(signal).catch((e) => {
      this.connecting = null;
      throw e;
    });
    return this.connecting;
  }

  async listTools(signal?: CancelSignal): Promise<McpToolInfo[]> {
    await this.connect(signal);
    const tools: McpToolInfo[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = (await this.request("tools/list", cursor ? { cursor } : {}, signal)) as { tools?: unknown[]; nextCursor?: string };
      for (const t of r.tools ?? []) {
        const info = toolInfo(t);
        if (info) tools.push(info);
      }
      if (!r.nextCursor) break;
      cursor = r.nextCursor;
    }
    return tools;
  }

  async callTool(name: string, args: Record<string, unknown>, signal?: CancelSignal): Promise<McpCallResult> {
    await this.connect(signal);
    const r = (await this.request("tools/call", { name, arguments: args }, signal)) as {
      content?: { type?: string; text?: string; mimeType?: string; uri?: string; resource?: { uri?: string; text?: string } }[];
      structuredContent?: unknown;
      isError?: boolean;
    };
    const parts = (r.content ?? []).map((c) => {
      if (c.type === "text") return c.text ?? "";
      if (c.type === "resource") return c.resource?.text ?? `[resource ${c.resource?.uri ?? ""}]`;
      if (c.type === "resource_link") return `[link ${c.uri ?? ""}]`;
      return `[${c.type ?? "unknown"} content${c.mimeType ? ` (${c.mimeType})` : ""} not shown]`;
    });
    const text = parts.join("\n").trim() || (r.structuredContent !== undefined ? JSON.stringify(r.structuredContent) : "");
    return { isError: r.isError === true, text };
  }

  private async initialize(signal?: CancelSignal): Promise<McpServerInfo> {
    this.session = null;
    this.version = null;
    const r = (await this.request("initialize", {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: this.client,
    }, signal, true)) as { protocolVersion?: string; serverInfo?: { name?: string; version?: string }; instructions?: string; capabilities?: { tools?: unknown } };
    const version = r.protocolVersion ?? "";
    if (!KNOWN_VERSIONS.includes(version)) throw new McpError(`The server speaks MCP version ${version || "(none)"}, which this app does not.`);
    if (!r.capabilities?.tools) throw new McpError("The server offers no tools.");
    this.version = version;
    await this.notify("notifications/initialized", signal);
    return {
      name: r.serverInfo?.name ?? "(unnamed)", version: r.serverInfo?.version ?? "",
      protocolVersion: version, ...(r.instructions ? { instructions: r.instructions } : {}),
    };
  }

  private headers(): Record<string, string> {
    return {
      ...(this.session ? { "mcp-session-id": this.session } : {}),
      ...(this.version ? { "mcp-protocol-version": this.version } : {}),
    };
  }

  private async notify(method: string, signal?: CancelSignal): Promise<void> {
    const r = await this.egress.exchange({
      url: this.endpoint, method: "POST", purpose: "mcp:notify", timeoutMs: this.timeoutMs, headers: this.headers(),
      body: { jsonrpc: "2.0", method }, ...(signal ? { signal } : {}),
    });
    if (!r.ok) throw failure(r);
    if (r.kind === "stream") for await (const _ of r.messages) { /* drain */ }
  }

  private async request(method: string, params: Record<string, unknown>, signal?: CancelSignal, initializing = false, retried = false): Promise<unknown> {
    const id = this.nextId++;
    const r = await this.egress.exchange({
      url: this.endpoint, method: "POST", purpose: `mcp:${method}`, timeoutMs: this.timeoutMs, headers: this.headers(),
      body: { jsonrpc: "2.0", id, method, params }, ...(signal ? { signal } : {}),
    });
    if (!r.ok) {
      // A session the server has forgotten: start a new one, once (MCP §Session Management).
      if (r.code === "http" && r.status === 404 && this.session && !initializing && !retried) {
        this.connecting = null;
        await this.connect(signal);
        return this.request(method, params, signal, false, true);
      }
      throw failure(r);
    }
    if (initializing) this.session = r.header("mcp-session-id");
    let answer: RpcAnswer | null = null;
    if (r.kind === "json") {
      answer = pick(r.data, id);
    } else if (r.kind === "stream") {
      for await (const m of r.messages) {
        let data: unknown;
        try {
          data = JSON.parse(m.data);
        } catch {
          continue;
        }
        answer = pick(data, id);
        if (answer) break; // leaving the loop closes the stream
      }
    }
    if (!answer) throw new McpError(`The server did not answer ${method}.`);
    if (answer.error) throw new McpError(`The server refused ${method}: ${answer.error.message ?? `error ${answer.error.code ?? ""}`}`, "server");
    return answer.result ?? {};
  }
}

/* The answer with this id in a JSON-RPC message or batch, ignoring the server's own notifications and requests. */
function pick(data: unknown, id: number): RpcAnswer | null {
  for (const m of Array.isArray(data) ? data : [data]) {
    if (m && typeof m === "object" && (m as { id?: unknown }).id === id && !("method" in m)) return m as RpcAnswer;
  }
  return null;
}

function toolInfo(t: unknown): McpToolInfo | null {
  if (!t || typeof t !== "object") return null;
  const o = t as Record<string, unknown>;
  if (typeof o.name !== "string" || !o.name) return null;
  const a = (o.annotations && typeof o.annotations === "object" ? o.annotations : {}) as Record<string, unknown>;
  const bool = (k: string) => (typeof a[k] === "boolean" ? { [k]: a[k] as boolean } : {});
  const annotations = { ...bool("readOnlyHint"), ...bool("destructiveHint"), ...bool("idempotentHint"), ...bool("openWorldHint"), ...(typeof a.title === "string" ? { title: a.title } : {}) };
  return {
    name: o.name,
    ...(typeof o.title === "string" ? { title: o.title } : {}),
    ...(typeof o.description === "string" ? { description: o.description } : {}),
    ...(o.inputSchema && typeof o.inputSchema === "object" ? { inputSchema: o.inputSchema as Record<string, unknown> } : {}),
    ...(Object.keys(annotations).length ? { annotations } : {}),
  };
}

function failure(f: EgressFailure): McpError {
  if (f.code === "cancelled") return new McpError("Stopped.", "cancelled");
  return new McpError(f.message, f.code === "http" ? "server" : "network");
}
