/* A passage from the browser app to MCP servers on this computer (decision D16). Servers such as
   REA do not answer browsers' CORS checks, so the page cannot call them directly. The app's own
   dev (or preview) server forwards /local-mcp/<port>/<path> to http://127.0.0.1:<port>/<path>.

   Only the Fortress page itself may use it: the browser marks the page's own requests
   "Sec-Fetch-Site: same-origin", which other websites cannot fake, so a site you visit cannot
   reach your tool servers through it. Only POST, GET and DELETE pass, with only the headers MCP
   needs; no cookies or credentials are forwarded. This runs in Node beside the app, not in it:
   the app's requests still go through its network gateway (switches and audit log) first. */
import { request } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

export const BRIDGE_PREFIX = "/local-mcp/";
const PASS_REQUEST = ["content-type", "accept", "mcp-session-id", "mcp-protocol-version", "last-event-id"];
const PASS_RESPONSE = ["content-type", "mcp-session-id", "cache-control"];

/* Exported for tests. */
export function bridge(req: IncomingMessage, res: ServerResponse, next: () => void, ownPort: () => number | undefined): void {
  if (!req.url?.startsWith(BRIDGE_PREFIX)) return next();
  const refuse = (status: number, message: string): void => void res.writeHead(status, { "content-type": "text/plain" }).end(message);
  if (req.headers["sec-fetch-site"] !== "same-origin") return refuse(403, "Only the Fortress page may use this passage.");
  if (!["POST", "GET", "DELETE"].includes(req.method ?? "")) return refuse(405, "Method not allowed.");
  const m = /^\/local-mcp\/(\d{1,5})(\/[^?#]*)?(\?[^#]*)?$/.exec(req.url);
  const port = m ? Number(m[1]) : 0;
  if (!m || port < 1 || port > 65535 || port === ownPort()) return refuse(400, "Expected /local-mcp/<port>/<path> for a server on this computer.");

  const headers: Record<string, string> = {};
  for (const h of PASS_REQUEST) {
    const v = req.headers[h];
    if (typeof v === "string") headers[h] = v;
  }
  const upstream = request(
    { host: "127.0.0.1", port, path: `${m[2] ?? "/"}${m[3] ?? ""}`, method: req.method, headers: { ...headers, host: `127.0.0.1:${port}` } },
    (answer) => {
      const out: Record<string, string> = {};
      for (const h of PASS_RESPONSE) {
        const v = answer.headers[h];
        if (typeof v === "string") out[h] = v;
      }
      res.writeHead(answer.statusCode ?? 502, out);
      answer.pipe(res);
    },
  );
  upstream.on("error", () => {
    if (!res.headersSent) refuse(502, `Nothing answered on port ${port} of this computer. Is the tool server running?`);
    else res.end();
  });
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
}

export function mcpBridge(): Plugin {
  return {
    name: "fortress-local-mcp-bridge",
    configureServer(server) {
      server.middlewares.use((req, res, next) => bridge(req, res, next, () => server.config.server.port));
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => bridge(req, res, next, () => server.config.preview.port));
    },
  };
}
