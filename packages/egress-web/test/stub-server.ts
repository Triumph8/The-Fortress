/* A tiny OpenAI-compatible server on 127.0.0.1 standing in for LM Studio. */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface StubOptions {
  models?: string[];
  pieces?: string[];
  pieceDelayMs?: number;
  redirectTo?: string;
  status?: number;
}

export async function startStub(opts: StubOptions = {}) {
  const requests: { method: string; url: string; body: unknown; headers: IncomingMessage["headers"] }[] = [];
  let closedEarly = false;
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    let raw = "";
    for await (const c of req) raw += c;
    requests.push({ method: req.method!, url: req.url!, body: raw ? JSON.parse(raw) : null, headers: req.headers });
    if (opts.redirectTo) return res.writeHead(302, { location: opts.redirectTo }).end();
    if (opts.status) return res.writeHead(opts.status, { "content-type": "text/plain" }).end("model not loaded");
    const path = req.url!.split("?")[0];
    if (path === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ object: "list", data: (opts.models ?? ["qwen-test"]).map((id) => ({ id, object: "model" })) }));
    }
    if (path === "/v1/embeddings") {
      const input = ((requests.at(-1)!.body as { input?: string[] }).input ?? []);
      res.writeHead(200, { "content-type": "application/json" });
      // reversed order with explicit indexes, as some servers do; vector = [length, vowel count, 1]
      const data = input.map((s, index) => ({ index, embedding: [s.length, (s.match(/[aeiou]/gi) ?? []).length, 1] })).reverse();
      return res.end(JSON.stringify({ object: "list", data }));
    }
    if (path === "/v1/chat/completions") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.on("close", () => { if (!res.writableEnded) closedEarly = true; });
      for (const p of opts.pieces ?? ["Hello", " from", " the stub."]) {
        if (res.destroyed) return;
        res.write(`data: ${JSON.stringify({ model: "qwen-test", choices: [{ delta: { content: p }, finish_reason: null }] })}\n\n`);
        await new Promise((r) => setTimeout(r, opts.pieceDelayMs ?? 2));
      }
      if (res.destroyed) return;
      res.write(`data: ${JSON.stringify({ model: "qwen-test", choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`);
      res.write("data: [DONE]\n\n");
      return res.end();
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return {
    endpoint: `http://127.0.0.1:${port}/v1`,
    requests,
    closedEarly: () => closedEarly,
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}
