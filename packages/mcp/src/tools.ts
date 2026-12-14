/* MCP servers as a source of tools for the orchestrator (contracts/tools-spec.md §9). The tools
   offered are the ones the person last fetched in Settings ("Check tools"), never a list fetched
   while answering: a server cannot add tools behind the person's back. Every MCP tool's output is
   untrusted, and its risk class comes from the person's choice or the server's annotations. */

import {
  type Clock, type Egress, isoFromMs, mcpRisk, type McpServer, type McpToolInfo, type ToolDefinition, ToolError, type ToolImpl, type ToolSource,
} from "@fortress/core";
import { McpClient, McpError, type McpServerInfo } from "./client.ts";

/* One client per server, so a session is reused; a changed address gets a new one. */
export class McpConnections {
  private readonly clients = new Map<string, McpClient>();

  /* `route` may change the address a client uses, e.g. the browser app's passage to servers on
     its own computer (apps/web/dev/mcp-bridge.ts). */
  constructor(
    private readonly egress: Egress,
    private readonly clientInfo: { name: string; version: string },
    private readonly route: (endpoint: string) => string = (e) => e,
  ) {}

  get(server: Pick<McpServer, "id" | "endpoint">): McpClient {
    const key = `${server.id} ${server.endpoint}`;
    let c = this.clients.get(key);
    if (!c) {
      for (const k of this.clients.keys()) if (k.startsWith(`${server.id} `)) this.clients.delete(k);
      c = new McpClient(this.egress, this.route(server.endpoint), this.clientInfo);
      this.clients.set(key, c);
    }
    return c;
  }

  forget(serverId: string): void {
    for (const k of this.clients.keys()) if (k.startsWith(`${serverId} `)) this.clients.delete(k);
  }
}

const slug = (s: string) => s.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");

/* The name the model sees: "<server>_<tool>" (one underscore, which Markdown leaves alone inside a word), within [A-Za-z0-9_-]{1,64} and unique. */
export function modelToolName(serverName: string, toolName: string, taken: Set<string>): string {
  const tool = slug(toolName) || "tool";
  const server = (slug(serverName) || "mcp").slice(0, 20);
  const base = `${server}_${tool}`.slice(0, 64);
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base.slice(0, 64 - `_${n}`.length)}_${n}`;
  taken.add(name);
  return name;
}

export function mcpDefinitions(servers: McpServer[], taken = new Set<string>()): { definition: ToolDefinition; server: McpServer; tool: McpToolInfo }[] {
  const out: { definition: ToolDefinition; server: McpServer; tool: McpToolInfo }[] = [];
  for (const server of servers) {
    for (const tool of server.tools) {
      out.push({
        server, tool,
        definition: {
          id: `mcp.${server.id}.${tool.name}`,
          name: modelToolName(server.name, tool.name, taken),
          title: tool.title ?? tool.annotations?.title ?? tool.name,
          description: tool.description ?? `${tool.name} from ${server.name}.`,
          parameters: tool.inputSchema?.type === "object" ? tool.inputSchema : { type: "object", properties: {} },
          risk: mcpRisk(tool, server.tool_risks[tool.name]),
          untrustedOutput: true,
          origin: { kind: "mcp", serverId: server.id, serverName: server.name },
        },
      });
    }
  }
  return out;
}

export function mcpTools(deps: { listServers: () => Promise<McpServer[]>; connections: McpConnections }): ToolSource {
  return {
    async catalog() {
      return mcpDefinitions(await deps.listServers()).map((d) => d.definition);
    },
    async list() {
      const enabled = (await deps.listServers()).filter((s) => s.enabled);
      return mcpDefinitions(enabled).map(({ definition, server, tool }): ToolImpl => ({
        definition,
        async run(args, ctx) {
          try {
            const r = await deps.connections.get(server).callTool(tool.name, args, ctx.signal);
            if (r.isError) throw new ToolError(r.text || `${tool.name} failed on ${server.name}.`);
            return r.text || "(no output)";
          } catch (e) {
            if (e instanceof ToolError) throw e;
            if (e instanceof McpError) throw new ToolError(`${server.name}: ${e.message}`);
            throw e;
          }
        },
      }));
    },
  };
}

/* "Check tools" in Settings: connects, fetches the tool list and stores it. */
export async function refreshServer(
  server: McpServer, deps: { connections: McpConnections; save: (s: McpServer) => Promise<void>; clock: Clock },
): Promise<{ server: McpServer; info: McpServerInfo }> {
  const client = deps.connections.get(server);
  const info = await client.connect();
  const tools = await client.listTools();
  const updated: McpServer = { ...server, tools, updated_at: isoFromMs(deps.clock.nowMs()) };
  await deps.save(updated);
  return { server: updated, info };
}
