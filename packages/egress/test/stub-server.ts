/* A tiny OpenAI-compatible server on 127.0.0.1 standing in for LM Studio. */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface StubOptions {
  models?: string[];
  pieces?: string[];
  pieceDelayMs?: number;
  redirectTo?: string;
  status?: number;
  /* One reply per chat request, in order: text pieces and/or tool calls (arguments sent in two halves). */
  rounds?: { pieces?: string[]; toolCalls?: { id?: string; name: string; arguments: string }[] }[];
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
    if (path === "/v1/chat/completions" && opts.rounds) {
      const n = requests.filter((q) => q.url.startsWith("/v1/chat/completions")).length - 1;
      const round = opts.rounds[Math.min(n, opts.rounds.length - 1)]!;
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (choice: unknown) => res.write(`data: ${JSON.stringify({ model: "qwen-test", choices: [choice] })}\n\n`);
      for (const p of round.pieces ?? []) send({ delta: { content: p }, finish_reason: null });
      (round.toolCalls ?? []).forEach((c, index) => {
        const half = Math.floor(c.arguments.length / 2);
        send({ delta: { tool_calls: [{ index, ...(c.id ? { id: c.id } : {}), type: "function", function: { name: c.name, arguments: c.arguments.slice(0, half) } }] }, finish_reason: null });
        send({ delta: { tool_calls: [{ index, function: { arguments: c.arguments.slice(half) } }] }, finish_reason: null });
      });
      send({ delta: {}, finish_reason: round.toolCalls?.length ? "tool_calls" : "stop" });
      res.write("data: [DONE]\n\n");
      return res.end();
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
