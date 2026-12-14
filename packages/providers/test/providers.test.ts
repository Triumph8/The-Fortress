import { DEFAULT_PERSONA, ConversationService, createUuidV7, type GenerateEvent, type ProviderConfig } from "@fortress/core";
import { createEgress } from "@fortress/egress";
import { migrate, SqliteStore } from "@fortress/storage-web";
import { openMemoryDriver } from "@fortress/storage-web/memory";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { startStub } from "../../egress/test/stub-server.ts";
import { buildProvider, embeddingAccess, MOCK_MODEL, MockProvider, OpenAICompatibleProvider } from "../src/index.ts";

const never = { aborted: false, addEventListener() {}, removeEventListener() {} };
const collect = async <T>(g: AsyncIterable<T>) => { const o: T[] = []; for await (const x of g) o.push(x); return o; };
const text = (evs: GenerateEvent[]) => evs.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta);

const config = (endpoint: string, options: Record<string, unknown> = {}): ProviderConfig => ({
  id: "lm", kind: "openai-compatible", display_name: "LM Studio", endpoint, enabled: true, options,
  created_at: "2026-12-13T10:00:00.000Z", updated_at: "2026-12-13T10:00:00.000Z",
});

let stub: Awaited<ReturnType<typeof startStub>> | null = null;
afterEach(async () => { await stub?.close(); stub = null; });

describe("mock provider (provider-spec §4)", () => {
  it("replies with the exact script, split at spaces", async () => {
    const evs = await collect(new MockProvider("mock").generate({ model: "fortress-mock", messages: [{ role: "user", content: "Hi there" }] }, never));
    expect(text(evs)).toEqual(["Test ", "provider ", "(not ", "AI). ", "You ", "said: ", '"Hi ', 'there"']);
    expect(text(evs).join("")).toBe('Test provider (not AI). You said: "Hi there"');
    expect(evs.at(-1)).toEqual({ type: "done", finishReason: "stop", model: "fortress-mock" });
  });

  it("/fail gives an internal error after the first piece", async () => {
    const evs = await collect(new MockProvider("mock").generate({ model: "m", messages: [{ role: "user", content: "/fail" }] }, never));
    expect(evs.map((e) => e.type)).toEqual(["text", "error"]);
    expect(evs[1]).toMatchObject({ error: { code: "internal" } });
  });

  it("stops when cancelled", async () => {
    const c = new AbortController();
    const p = new MockProvider("mock", async () => c.abort());
    const evs = await collect(p.generate({ model: "m", messages: [{ role: "user", content: "a b c d" }] }, c.signal));
    expect(evs.map((e) => e.type)).toEqual(["text", "done"]);
    expect(evs[1]).toMatchObject({ finishReason: "cancelled" });
  });

  it("is on-device and reports its one model", async () => {
    const p = new MockProvider("mock");
    expect(p.locality).toBe("on-device");
    expect((await p.discover()).models).toMatchObject([{ id: "fortress-mock", contextWindow: 4096, capabilities: { streaming: true, toolCalling: true } }]);
  });
});

const egressWith = (settings: Record<string, unknown>) =>
  createEgress({ transport: fetch, settings: async () => settings, audit: async () => {} });

describe("openai-compatible provider", () => {

  it("derives locality from its endpoint", () => {
    const e = egressWith({});
    expect(new OpenAICompatibleProvider(config("http://localhost:1234/v1"), e).locality).toBe("local-network");
    expect(new OpenAICompatibleProvider(config("https://api.example.com/v1"), e).locality).toBe("internet");
  });

  it("discovery while blocked reports policy-blocked and sends nothing", async () => {
    stub = await startStub();
    const p = new OpenAICompatibleProvider(config(stub.endpoint), egressWith({}));
    expect(await p.discover()).toMatchObject({ availability: "unavailable", reason: "policy-blocked", models: [] });
    expect(stub.requests).toEqual([]);
  });

  it("discovers models (configured default first) and streams a reply", async () => {
    stub = await startStub({ models: ["a-model", "qwen-test"] });
    const p = new OpenAICompatibleProvider(config(stub.endpoint, { default_model: "qwen-test", context_window: 8192 }), egressWith({ "network.local_network.enabled": true }));
    const status = await p.discover();
    expect(status.models.map((m) => [m.id, m.contextWindow])).toEqual([["qwen-test", 8192], ["a-model", 8192]]);
    const evs = await collect(p.generate({ model: "qwen-test", messages: [{ role: "user", content: "Hi" }] }, never));
    expect(text(evs).join("")).toBe("Hello from the stub.");
    expect(evs.at(-1)).toEqual({ type: "done", finishReason: "stop", model: "qwen-test" });
    expect(stub.requests[1]!.body).toMatchObject({ model: "qwen-test", stream: true, messages: [{ role: "user", content: "Hi" }] });
  });

  it("a server with no model loaded asks the user to act", async () => {
    stub = await startStub({ models: [] });
    const p = new OpenAICompatibleProvider(config(stub.endpoint), egressWith({ "network.local_network.enabled": true }));
    expect(await p.discover()).toMatchObject({ availability: "needs-user-action", reason: "no-models" });
  });

  it("an unreachable server is unavailable, not an exception", async () => {
    const p = new OpenAICompatibleProvider(config("http://127.0.0.1:9/v1"), egressWith({ "network.local_network.enabled": true }));
    expect(await p.discover()).toMatchObject({ availability: "unavailable", reason: "server-unreachable" });
    const evs = await collect(p.generate({ model: "x", messages: [] }, never));
    expect(evs).toMatchObject([{ type: "error", error: { code: "network" } }]);
  });

  it("end to end: a conversation turn against the stub server, saved to SQLite", async () => {
    stub = await startStub();
    const driver = await openMemoryDriver();
    await migrate(driver, "2026-12-13T10:00:00.000Z");
    const store = new SqliteStore(driver);
    await store.setSetting("network.local_network.enabled", true);
    await store.upsertProviderConfig(config(stub.endpoint));
    let t = Date.parse("2026-12-13T10:00:00.000Z");
    const clock = { nowMs: () => (t += 1) };
    const egress = createEgress({ transport: fetch, settings: () => store.getSettings(), audit: async (detail) => store.appendAudit({ id: crypto.randomUUID(), at: "2026-12-13T10:00:00.000Z", kind: "egress", detail }) });
    const svc = new ConversationService({
      store, clock, ids: createUuidV7(clock.nowMs, (n) => new Uint8Array(randomBytes(n))), persona: DEFAULT_PERSONA,
      providers: async () => (await store.listProviderConfigs()).map((c) => ({ config: c, provider: buildProvider(c, { egress })! })),
    });
    const c = await svc.create();
    const evs = await collect(svc.send(c.id, "Hello", never));
    expect(evs.find((e) => e.type === "meta")).toMatchObject({ providerId: "lm", model: "qwen-test", fallback: false });
    expect((await store.listMessages(c.id))[1]).toMatchObject({ content: "Hello from the stub.", status: "complete", provider_id: "lm" });
    expect((await store.listAudit(10)).map((a) => a.detail.purpose).sort()).toEqual(["provider:discover", "provider:generate"]);
  });
});

describe("embeddings (OpenAI-compatible)", () => {
  it("returns vectors in input order, through the policy-checked gateway", async () => {
    stub = await startStub();
    const access = embeddingAccess(config(stub.endpoint, { embedding_model: "nomic-embed" }), egressWith({ "network.local_network.enabled": true }));
    if (!access.available) throw new Error(access.reason);
    expect(access.provider.key).toBe("lm/nomic-embed");
    const v = await access.provider.embed(["abc", "aeiou!"]);
    expect(v.map((x) => Array.from(x))).toEqual([[3, 1, 1], [6, 5, 1]]);
    expect(stub.requests[0]!.body).toEqual({ model: "nomic-embed", input: ["abc", "aeiou!"] });
  });

  it("explains why semantic indexing is unavailable", () => {
    const e = egressWith({});
    expect(embeddingAccess(null, e)).toEqual({ available: false, reason: "No embedding model is configured." });
    expect(embeddingAccess(config("http://127.0.0.1:1234/v1"), e)).toMatchObject({ available: false, reason: expect.stringMatching(/No embedding model is set/) });
    expect(embeddingAccess({ ...config("http://127.0.0.1:1234/v1", { embedding_model: "m" }), enabled: false }, e)).toMatchObject({ reason: expect.stringMatching(/switched off/) });
    expect(embeddingAccess(config("https://api.example.com/v1", { embedding_model: "m" }), e)).toMatchObject({ reason: expect.stringMatching(/never leaves your network/) });
  });

  it("a blocked network becomes an error the library reports, not a crash", async () => {
    stub = await startStub();
    const access = embeddingAccess(config("http://192.168.1.50:1234/v1", { embedding_model: "m" }), egressWith({}));
    if (!access.available) throw new Error(access.reason);
    await expect(access.provider.embed(["x"])).rejects.toThrow(/local network/i);
  });
});

describe("MockProvider /tool (tools-spec §6)", () => {
  const channel = (outcome: { ok: boolean; content: string }) => {
    const calls: unknown[] = [];
    return { calls, tools: { definitions: [{ name: "current_time", description: "", parameters: { type: "object", properties: {} } }], call: async (c: unknown) => (calls.push(c), outcome) } };
  };
  const run = async (p: MockProvider, content: string, tools?: ReturnType<typeof channel>["tools"]) => {
    const events: { type: string; [k: string]: unknown }[] = [];
    for await (const e of p.generate({ model: MOCK_MODEL, messages: [{ role: "user", content }], ...(tools ? { tools } : {}) }, new AbortController().signal)) events.push(e);
    return events;
  };

  it("calls the named tool once with the JSON arguments and reports the result", async () => {
    const ch = channel({ ok: true, content: "2026-12-14T10:00:00.000Z" });
    const events = await run(new MockProvider("m"), '/tool current_time {"x": 1}', ch.tools);
    expect(ch.calls).toEqual([{ id: "call-1", name: "current_time", arguments: { x: 1 } }]);
    expect(events.slice(0, 2)).toEqual([
      { type: "tool-call", id: "call-1", name: "current_time", arguments: { x: 1 } },
      { type: "tool-result", id: "call-1", ok: true },
    ]);
    expect(events.filter((e) => e.type === "text").map((e) => e.delta).join("")).toBe('Test provider (not AI). current_time returned: "2026-12-14T10:00:00.000Z"');
  });

  it("says when the tool failed, and without tools just echoes", async () => {
    const ch = channel({ ok: false, content: "The user did not allow this call (you declined it)." });
    const failed = await run(new MockProvider("m"), "/tool current_time", ch.tools);
    expect(failed.filter((e) => e.type === "text").map((e) => e.delta).join("")).toBe('Test provider (not AI). current_time failed: "The user did not allow this call (you declined it)."');
    const plain = await run(new MockProvider("m"), "/tool current_time");
    expect(plain.filter((e) => e.type === "text").map((e) => e.delta).join("")).toBe('Test provider (not AI). You said: "/tool current_time"');
  });
});

describe("openai-compatible tool calling (tools-spec §6)", () => {
  const local = () => egressWith({ "network.local_network.enabled": true });
  const defs = [{ name: "memory_search", description: "Search memories.", parameters: { type: "object", properties: { query: { type: "string" } } } }];
  const channel = (answer: (c: { id: string; name: string; arguments: unknown }) => { ok: boolean; content: string }) => {
    const calls: { id: string; name: string; arguments: unknown }[] = [];
    return { calls, tools: { definitions: defs, call: async (c: { id: string; name: string; arguments: unknown }) => (calls.push(c), answer(c)) } };
  };
  type Body = { messages: Record<string, unknown>[]; tools?: { type: string; function: { name: string } }[] };
  const bodies = () => stub!.requests.filter((r) => r.url.startsWith("/v1/chat/completions")).map((r) => r.body as Body);

  it("is off unless switched on: no tools are sent and capabilities say so", async () => {
    stub = await startStub();
    const p = new OpenAICompatibleProvider(config(stub.endpoint), local());
    expect((await p.discover()).models[0]!.capabilities.toolCalling).toBe(false);
    const ch = channel(() => ({ ok: true, content: "x" }));
    await collect(p.generate({ model: "qwen-test", messages: [{ role: "user", content: "Hi" }], tools: ch.tools }, never));
    expect(bodies()[0]!.tools).toBeUndefined();
    expect(ch.calls).toEqual([]);
  });

  it("relays a call split across chunks, sends the result back and streams the answer", async () => {
    stub = await startStub({
      rounds: [
        { pieces: ["Checking."], toolCalls: [{ id: "c1", name: "memory_search", arguments: '{"query": "bees"}' }] },
        { pieces: ["You keep", " bees."] },
      ],
    });
    const p = new OpenAICompatibleProvider(config(stub.endpoint, { tool_calling: true }), local());
    expect((await p.discover()).models[0]!.capabilities.toolCalling).toBe(true);
    const ch = channel(() => ({ ok: true, content: "[m1] Keeps bees." }));
    const evs = await collect(p.generate({ model: "qwen-test", messages: [{ role: "user", content: "What do I keep?" }], tools: ch.tools }, never));
    expect(ch.calls).toEqual([{ id: "c1", name: "memory_search", arguments: { query: "bees" } }]);
    expect(evs.filter((e) => e.type === "tool-call" || e.type === "tool-result")).toEqual([
      { type: "tool-call", id: "c1", name: "memory_search", arguments: { query: "bees" } },
      { type: "tool-result", id: "c1", ok: true },
    ]);
    expect(text(evs).join("")).toBe("Checking.\n\nYou keep bees.");
    expect(evs.at(-1)).toEqual({ type: "done", finishReason: "stop", model: "qwen-test" });
    const [first, second] = bodies();
    expect(first!.tools).toEqual([{ type: "function", function: { name: "memory_search", description: "Search memories.", parameters: defs[0]!.parameters } }]);
    expect(second!.messages.slice(1)).toEqual([
      { role: "assistant", content: "Checking.", tool_calls: [{ id: "c1", type: "function", function: { name: "memory_search", arguments: '{"query": "bees"}' } }] },
      { role: "tool", tool_call_id: "c1", content: "[m1] Keeps bees." },
    ]);
  });

  it("passes arguments that are not JSON on as text, and names calls the server left unnamed", async () => {
    stub = await startStub({ rounds: [{ toolCalls: [{ name: "memory_search", arguments: "query=bees" }] }, { pieces: ["Done."] }] });
    const p = new OpenAICompatibleProvider(config(stub.endpoint, { tool_calling: true }), local());
    const ch = channel(() => ({ ok: false, content: "Arguments must be a JSON object." }));
    await collect(p.generate({ model: "qwen-test", messages: [{ role: "user", content: "x" }], tools: ch.tools }, never));
    expect(ch.calls).toEqual([{ id: "call-1-1", name: "memory_search", arguments: "query=bees" }]);
  });

  it("stops offering tools after the round limit, so a model that keeps calling still ends", async () => {
    stub = await startStub({ rounds: [{ toolCalls: [{ id: "c", name: "memory_search", arguments: "{}" }] }] });
    const p = new OpenAICompatibleProvider(config(stub.endpoint, { tool_calling: true }), local());
    const ch = channel(() => ({ ok: false, content: "Tool limit reached for this message." }));
    const evs = await collect(p.generate({ model: "qwen-test", messages: [{ role: "user", content: "x" }], tools: ch.tools }, never));
    expect(ch.calls).toHaveLength(10);
    expect(bodies()).toHaveLength(11);
    expect(bodies()[10]!.tools).toBeUndefined();
    expect(evs.at(-1)).toMatchObject({ type: "done", finishReason: "stop" });
  });
});
