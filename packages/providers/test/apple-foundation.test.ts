/* Apple's on-device model provider against a scripted native side (the real one is Swift and runs
   only on an iPhone; its own tests run on GitHub's Macs). Covers provider-spec §1–§2 and §5 and the
   no-fallback rule of acceptance test T7. */
import {
  ConversationService, createUuidV7, DEFAULT_PERSONA, type GenerateEvent, NETWORK_SETTINGS, type ProviderConfig, type ResponseSchema,
} from "@fortress/core";
import { createEgress } from "@fortress/egress";
import { migrate, SqliteStore } from "@fortress/storage-web";
import { openMemoryDriver } from "@fortress/storage-web/memory";
import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  APPLE_MODEL, AppleFoundationProvider, buildProvider, type FoundationModelsBridge, type FoundationModelsEvent,
  type FoundationModelsRequest, type FoundationModelsStatus, withPropertyOrder,
} from "../src/index.ts";

const never = { aborted: false, addEventListener() {}, removeEventListener() {} };
const collect = async <T>(g: AsyncIterable<T>) => { const o: T[] = []; for await (const x of g) o.push(x); return o; };
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/* A native side that answers each request with a script, one event per tick, like the real
   module (its events arrive later, from another thread). */
function fake(opts: {
  status?: FoundationModelsStatus | (() => Promise<FoundationModelsStatus>);
  script?: (req: FoundationModelsRequest) => FoundationModelsEvent[];
} = {}) {
  const requests: FoundationModelsRequest[] = [];
  const cancel = vi.fn();
  // After a "tool-call" the script waits for its answer, as the Swift side does.
  const results: { callId: string; output: string }[] = [];
  const waiting = new Map<string, () => void>();
  const bridge: FoundationModelsBridge = {
    status: typeof opts.status === "function" ? opts.status : async () => (opts.status as FoundationModelsStatus | undefined) ?? { availability: "available", contextSize: 4096 },
    run(req, onEvent) {
      requests.push(req);
      const events = (opts.script ?? (() => [{ type: "text", delta: "Hello" }, { type: "text", delta: " there." }, { type: "done", finishReason: "stop" }]))(req);
      let stopped = false;
      void (async () => {
        for (const e of events) {
          await tick();
          if (stopped) return;
          const answered = e.type === "tool-call" ? new Promise<void>((r) => waiting.set(e.callId, r)) : null;
          onEvent(e);
          if (answered) await answered;
        }
      })();
      return {
        cancel: () => { stopped = true; cancel(); },
        toolResult: (callId: string, output: string) => { results.push({ callId, output }); waiting.get(callId)?.(); },
      };
    },
  };
  return { bridge, requests, cancel, results };
}

const request = (extra: object = {}) => ({ model: APPLE_MODEL, messages: [{ role: "system" as const, content: "Be brief." }, { role: "user" as const, content: "Hi" }], ...extra });

describe("Apple on-device model provider", () => {
  it("is on-device and reports one model with guided structured output and tool calling", async () => {
    const p = new AppleFoundationProvider("apple", fake({ status: { availability: "available", contextSize: 8192 } }).bridge);
    expect(p.locality).toBe("on-device");
    expect(p.kind).toBe("apple-foundation");
    const st = await p.discover();
    expect(st.availability).toBe("available");
    expect(st.models).toEqual([{ id: APPLE_MODEL, contextWindow: 8192, capabilities: { streaming: true, structuredOutput: "guided", toolCalling: true, imageInput: false } }]);
  });

  it("uses Apple's documented 4,096 tokens when iOS does not report the context size", async () => {
    const st = await new AppleFoundationProvider("apple", fake({ status: { availability: "available" } }).bridge).discover();
    expect(st.models[0]?.contextWindow).toBe(4096);
  });

  it.each([
    ["device-not-eligible", "unavailable", /can't run Apple Intelligence/],
    ["apple-intelligence-off", "needs-user-action", /Turn on Apple Intelligence/],
    ["model-not-ready", "preparing", /downloading/],
    ["ios-too-old", "unavailable", /iOS 26/],
    ["something-new", "unavailable", /something-new/],
  ])("reports %s as %s, with no models", async (reason, availability, message) => {
    const st = await new AppleFoundationProvider("apple", fake({ status: { availability: "unavailable", reason } }).bridge).discover();
    expect(st).toMatchObject({ availability, reason, models: [] });
    expect(st.message).toMatch(message);
  });

  it("discover() never throws (provider-spec §2.1)", async () => {
    const st = await new AppleFoundationProvider("apple", fake({ status: async () => { throw new Error("bridge gone"); } }).bridge).discover();
    expect(st).toMatchObject({ availability: "unavailable", reason: "internal", models: [] });
    expect(st.message).toMatch(/bridge gone/);
  });

  it("streams text, then exactly one done, and passes the conversation and options to iOS", async () => {
    const f = fake();
    const evs = await collect(new AppleFoundationProvider("apple", f.bridge).generate(request({ temperature: 0.3, maxOutputTokens: 200 }), never));
    expect(evs).toEqual([
      { type: "text", delta: "Hello" }, { type: "text", delta: " there." }, { type: "done", finishReason: "stop", model: APPLE_MODEL },
    ]);
    expect(f.requests).toEqual([{ messages: request().messages, temperature: 0.3, maxOutputTokens: 200 }]);
  });

  it("Stop cancels the native request and ends at once with done (cancelled)", async () => {
    const f = fake({ script: () => [{ type: "text", delta: "one " }, { type: "text", delta: "two " }, { type: "text", delta: "three" }, { type: "done", finishReason: "stop" }] });
    const ac = new AbortController();
    const evs: GenerateEvent[] = [];
    for await (const e of new AppleFoundationProvider("apple", f.bridge).generate(request(), ac.signal)) {
      evs.push(e);
      if (e.type === "text") ac.abort();
    }
    expect(evs).toEqual([{ type: "text", delta: "one " }, { type: "done", finishReason: "cancelled", model: APPLE_MODEL }]);
    expect(f.cancel).toHaveBeenCalledTimes(1);
  });

  it("an already-stopped request never reaches iOS", async () => {
    const f = fake();
    const ac = new AbortController();
    ac.abort();
    expect(await collect(new AppleFoundationProvider("apple", f.bridge).generate(request(), ac.signal))).toEqual([{ type: "done", finishReason: "cancelled", model: APPLE_MODEL }]);
    expect(f.requests).toEqual([]);
  });

  it("passes the model's errors on as provider errors, and never throws", async () => {
    const run = (e: FoundationModelsEvent) => collect(new AppleFoundationProvider("apple", fake({ script: () => [{ type: "text", delta: "Par" }, e] }).bridge).generate(request(), never));
    expect(await run({ type: "error", code: "context-overflow", retryable: false, message: "Too long." })).toEqual([
      { type: "text", delta: "Par" }, { type: "error", error: { code: "context-overflow", retryable: false, message: "Too long." } },
    ]);
    expect((await run({ type: "error", code: "guardrail", retryable: false, message: "Declined." })).at(-1)).toMatchObject({ error: { code: "guardrail" } });
    expect((await run({ type: "error", code: "weird", retryable: true, message: "?" })).at(-1)).toMatchObject({ error: { code: "internal", retryable: true } });
    expect((await run({ type: "error", code: "cancelled", retryable: false, message: "Stopped." })).at(-1)).toEqual({ type: "done", finishReason: "cancelled", model: APPLE_MODEL });
  });

  it("a bridge that fails to start gives an error event, not an exception", async () => {
    const bridge: FoundationModelsBridge = { status: async () => ({ availability: "available" }), run: () => { throw new Error("no module"); } };
    expect(await collect(new AppleFoundationProvider("apple", bridge).generate(request(), never))).toEqual([
      { type: "error", error: { code: "internal", retryable: false, message: "Apple's model could not start: no module" } },
    ]);
  });

  it("is built only where the native bridge exists (the iPhone app)", () => {
    const egress = createEgress({ transport: async () => { throw new Error("no network"); }, settings: async () => ({}), audit: async () => {} });
    const config: ProviderConfig = { id: "a", kind: "apple-foundation", display_name: "Apple", endpoint: "", enabled: true, options: {}, created_at: "2026-12-14T10:00:00.000Z", updated_at: "2026-12-14T10:00:00.000Z" };
    expect(buildProvider(config, { egress })).toBeNull();
    expect(buildProvider(config, { egress, foundationModels: fake().bridge })).toBeInstanceOf(AppleFoundationProvider);
  });
});

describe("Apple on-device model: structured output (provider-spec §5)", () => {
  const schema: ResponseSchema = {
    type: "object",
    properties: { name: { type: "string" }, mood: { type: "string", enum: ["calm", "bright"] }, rating: { type: "integer", minimum: 1, maximum: 5 }, tags: { type: "array", items: { type: "string" }, maxItems: 2 }, note: { type: "string" } },
    required: ["name", "mood", "rating", "tags"],
  };
  const reply = (json: string) => fake({ script: () => [{ type: "structured", json }, { type: "done", finishReason: "stop" }] });

  it("sends the schema with its property order and returns the checked value", async () => {
    const f = reply(JSON.stringify({ name: "Hall", mood: "calm", rating: 4, tags: ["ice"], note: null }));
    const evs = await collect(new AppleFoundationProvider("apple", f.bridge).generate(request({ responseSchema: schema }), never));
    expect(evs).toEqual([{ type: "structured", value: { name: "Hall", mood: "calm", rating: 4, tags: ["ice"] } }, { type: "done", finishReason: "stop", model: APPLE_MODEL }]);
    expect(f.requests[0]?.schema).toEqual(withPropertyOrder(schema));
    expect((f.requests[0]?.schema as { "x-order": string[] })["x-order"]).toEqual(["name", "mood", "rating", "tags", "note"]);
  });

  it("rejects a reply that does not match the schema", async () => {
    const evs = await collect(new AppleFoundationProvider("apple", reply(JSON.stringify({ name: "Hall", mood: "angry", rating: 4, tags: [] })).bridge).generate(request({ responseSchema: schema }), never));
    expect(evs[0]).toMatchObject({ type: "error", error: { code: "internal", retryable: true } });
    expect((evs[0] as { error: { message: string } }).error.message).toMatch(/\$\.mood: must be one of/);
  });

  it("rejects a reply that is not JSON", async () => {
    const evs = await collect(new AppleFoundationProvider("apple", reply("{not json").bridge).generate(request({ responseSchema: schema }), never));
    expect(evs[0]).toMatchObject({ type: "error", error: { code: "internal" } });
  });

  it("refuses a schema outside the subset without calling iOS", async () => {
    const f = fake();
    const bad = { type: "object", properties: { when: { type: "string", format: "date" } } } as unknown as ResponseSchema;
    const evs = await collect(new AppleFoundationProvider("apple", f.bridge).generate(request({ responseSchema: bad }), never));
    expect(evs).toEqual([{ type: "error", error: { code: "unsupported", retryable: false, message: "This structured-output schema is not supported: $.when: \"format\" is not supported for string" } }]);
    expect(f.requests).toEqual([]);
  });
});

describe("Apple on-device model in a conversation (T7: no fallback to LM Studio)", () => {
  async function setup(appleStatus: FoundationModelsStatus, script?: () => FoundationModelsEvent[]) {
    const driver = await openMemoryDriver();
    await migrate(driver, "2026-12-14T10:00:00.000Z");
    const store = new SqliteStore(driver);
    await store.setSetting(NETWORK_SETTINGS.localNetwork, true);
    // LM Studio is reachable and has a model loaded, so it would be a working fallback if one were allowed.
    const transport = vi.fn(async (url: string) => {
      if (url.endsWith("/models")) {
        const body = { data: [{ id: "qwen" }] };
        return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body, body: null };
      }
      throw new Error("LM Studio must not be asked for a reply");
    });
    const chats = () => transport.mock.calls.filter(([url]) => url.endsWith("/chat/completions"));
    const egress = createEgress({ transport, settings: () => store.getSettings(), audit: async () => {} });
    const at = "2026-12-14T10:00:00.000Z";
    await store.upsertProviderConfig({ id: "apple", kind: "apple-foundation", display_name: "Apple on-device model", endpoint: "", enabled: true, options: {}, created_at: at, updated_at: at });
    await store.upsertProviderConfig({ id: "lm", kind: "openai-compatible", display_name: "LM Studio", endpoint: "http://192.168.1.20:1234/v1", enabled: true, options: {}, created_at: at, updated_at: at });
    await store.setSetting("default_provider_id", "apple");
    const bridge = fake({ status: appleStatus, ...(script ? { script } : {}) }).bridge;
    let t = Date.parse(at);
    const clock = { nowMs: () => (t += 1) };
    const svc = new ConversationService({
      store, clock, ids: createUuidV7(clock.nowMs, (n) => new Uint8Array(randomBytes(n))), persona: DEFAULT_PERSONA,
      providers: async () => (await store.listProviderConfigs()).map((c) => ({ config: c, provider: buildProvider(c, { egress, foundationModels: bridge })! })),
    });
    const conv = await svc.create();
    return { store, svc, conv, transport, chats };
  }

  it("replies on the phone and saves the reply with Apple's model id", async () => {
    const { svc, conv, store } = await setup({ availability: "available" });
    const evs = await collect(svc.send(conv.id, "Hello", never));
    expect(evs.filter((e) => e.type === "delta").map((e) => (e as { text: string }).text).join("")).toBe("Hello there.");
    const saved = (await store.listMessages(conv.id)).at(-1);
    expect(saved).toMatchObject({ role: "assistant", content: "Hello there.", provider_id: "apple", model_id: APPLE_MODEL, status: "complete" });
  });

  it("when Apple's model is unavailable, LM Studio on the network is not used instead", async () => {
    const { svc, conv, transport, chats } = await setup({ availability: "unavailable", reason: "model-not-ready" });
    const evs = await collect(svc.send(conv.id, "Hello", never));
    expect(evs.some((e) => e.type === "delta")).toBe(false);
    expect(evs.find((e) => e.type === "notice")).toMatchObject({ code: "unavailable" });
    expect(transport.mock.calls.some(([url]) => url.endsWith("/models"))).toBe(true); // LM Studio was up
    expect(chats()).toEqual([]);
  });

  it("when Apple's model fails mid-reply, the partial reply is kept and nothing else is asked", async () => {
    const { svc, conv, store, chats } = await setup({ availability: "available" }, () => [
      { type: "text", delta: "Part" }, { type: "error", code: "guardrail", retryable: false, message: "Apple's on-device model declined." },
    ]);
    const evs = await collect(svc.send(conv.id, "Hello", never));
    expect(evs.find((e) => e.type === "notice")).toMatchObject({ code: "provider-error" });
    expect((await store.listMessages(conv.id)).at(-1)).toMatchObject({ content: "Part", status: "partial" });
    expect(chats()).toEqual([]);
  });
});

describe("Apple on-device model: tools (tools-spec §6)", () => {
  const defs = [
    { name: "current_time", description: "The time.", parameters: { type: "object", properties: {} } },
    { name: "memory_search", description: "Search memories.", parameters: { type: "object", properties: { query: { type: "string", description: "Words" } }, required: ["query"] } },
    { name: "odd_tool", description: "Not in the subset.", parameters: { type: "object", properties: { x: { oneOf: [{ type: "string" }, { type: "integer" }] } } } },
  ];

  it("sends the tools that fit, relays a call to the orchestrator and answers the native side", async () => {
    const f = fake({
      script: () => [
        { type: "tool-call", callId: "c-1", name: "memory_search", arguments: '{"query":"bees"}' },
        { type: "text", delta: "You keep bees." },
        { type: "done", finishReason: "stop" },
      ],
    });
    const calls: unknown[] = [];
    const tools = { definitions: defs, call: async (c: unknown) => (calls.push(c), { ok: true, content: "[m1] Keeps bees." }) };
    const evs = await collect(new AppleFoundationProvider("apple", f.bridge).generate(request({ tools }), never));
    expect(f.requests[0]!.tools).toEqual([
      { name: "current_time", description: "The time.", parameters: { type: "object", properties: {} } },
      { name: "memory_search", description: "Search memories.", parameters: { type: "object", properties: { query: { type: "string", description: "Words" } }, required: ["query"], "x-order": ["query"] } },
    ]);
    expect(calls).toEqual([{ id: "c-1", name: "memory_search", arguments: { query: "bees" } }]);
    expect(f.results).toEqual([{ callId: "c-1", output: "[m1] Keeps bees." }]);
    expect(evs).toEqual([
      { type: "tool-call", id: "c-1", name: "memory_search", arguments: { query: "bees" } },
      { type: "tool-result", id: "c-1", ok: true },
      { type: "text", delta: "You keep bees." },
      { type: "done", finishReason: "stop", model: APPLE_MODEL },
    ]);
  });

  it("sends no tools without a channel or with a structured request, and answers a stray call", async () => {
    const f = fake({ script: () => [{ type: "tool-call", callId: "c-9", name: "current_time", arguments: "{}" }, { type: "done", finishReason: "stop" }] });
    const evs = await collect(new AppleFoundationProvider("apple", f.bridge).generate(request(), never));
    expect(f.requests[0]!.tools).toBeUndefined();
    expect(f.results).toEqual([{ callId: "c-9", output: "No tools are available." }]);
    expect(evs.map((e) => e.type)).toEqual(["done"]);
  });
});
