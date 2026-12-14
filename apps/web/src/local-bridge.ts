/* A tool server on this computer is reached through the app's own server (apps/web/dev/mcp-bridge.ts),
   since such servers do not allow browsers to call them directly. Only when the app itself is
   served from this computer; any other address is used as it is. */
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
export function viaLocalBridge(endpoint: string, page: { protocol: string; hostname: string; origin: string } | undefined = globalThis.location): string {
  try {
    const u = new URL(endpoint);
    if (!page || !LOOPBACK.has(page.hostname) || !LOOPBACK.has(u.hostname) || u.protocol !== "http:" || !u.port) return endpoint;
    if (u.origin === page.origin) return endpoint;
    return `${page.origin}/local-mcp/${u.port}${u.pathname}${u.search}`;
  } catch {
    return endpoint;
  }
}
