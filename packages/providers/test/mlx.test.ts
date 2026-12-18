/* MLX models on the iPhone (M6b), through a scripted bridge: availability, streaming, Stop,
   thinking tags, errors, and the pinned catalog. */
import { type CancelSignal, type GenerateEvent, type ProviderConfig } from "@fortress/core";
import { describe, expect, it } from "vitest";
import { buildProvider, MLX_CATALOG, type MlxBridge, type MlxEvent, type MlxRequest, mlxDownloadBytes, mlxFileUrl, MlxProvider, thinkFilter } from "../src/index.ts";

const config = (model: string): ProviderConfig => ({
  id: "p-mlx", kind: "mlx", display_name: "On-device", endpoint: "", enabled: true, options: { model }, created_at: "t", updated_at: "t",
});

function signal(): CancelSignal & { abort(): void } {
  let fn: (() => void) | null = null;
  let aborted = false;
  return {
    get aborted() { return aborted; },
    addEventListener: (_: "abort", f: () => void) => void (fn = f),
    removeEventListener: () => void (fn = null),
    abort() {
      aborted = true;
      fn?.();
    },
  };
}

function scripted(events: MlxEvent[] | ((req: MlxRequest, push: (e: MlxEvent) => void) => void), status: Awaited<ReturnType<MlxBridge["status"]>> = { availability: "available" }) {
  const runs: MlxRequest[] = [];
  let cancelled = 0;
  const bridge: MlxBridge = {
    status: async () => status,
    run(req, push) {
      runs.push(req);
      if (typeof events === "function") events(req, push);
      else queueMicrotask(() => events.forEach(push));
      return { cancel: () => void cancelled++ };
    },
  };
  return { bridge, runs, cancelled: () => cancelled };
}

const installed = (dir: string | null) => ({ directory: async () => dir });
async function collect(gen: AsyncIterable<GenerateEvent>) {
  const out: GenerateEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}
const msgs = [{ role: "user" as const, content: "Hello" }];

describe("MLX provider", () => {
  it("is available only on a capable iPhone with the model downloaded", async () => {
    const qwen = config("qwen3-1.7b-4bit");
    expect(await new MlxProvider(qwen, scripted([]).bridge, installed("/m")).discover()).toMatchObject({
      availability: "available", models: [{ id: "qwen3-1.7b-4bit", contextWindow: 8192, capabilities: { streaming: true, structuredOutput: "none", toolCalling: false } }],
    });
    expect(await new MlxProvider(qwen, scripted([]).bridge, installed(null)).discover()).toMatchObject({ availability: "needs-user-action", reason: "not-downloaded" });
    expect(await new MlxProvider(qwen, scripted([], { availability: "unavailable", reason: "simulator" }).bridge, installed("/m")).discover())
      .toMatchObject({ availability: "unavailable", message: expect.stringMatching(/Simulator/) });
    expect(await new MlxProvider(config("nope"), scripted([]).bridge, installed("/m")).discover()).toMatchObject({ reason: "unknown-model" });
    expect(buildProvider(qwen, { egress: {} as never })).toBeNull(); // no MLX outside the iPhone app
    expect(buildProvider(qwen, { egress: {} as never, mlx: { bridge: scripted([]).bridge, installed: installed("/m") } })).toBeInstanceOf(MlxProvider);
  });

  it("streams text, drops Qwen3's thinking, and passes the request on", async () => {
    const s = scripted([{ type: "text", delta: "<thi" }, { type: "text", delta: "nk>hmm</think>Hel" }, { type: "text", delta: "lo." }, { type: "done", finishReason: "stop" }]);
    const p = new MlxProvider(config("qwen3-0.6b-4bit"), s.bridge, installed("/models/qwen3-0.6b-4bit"));
    const events = await collect(p.generate({ model: "qwen3-0.6b-4bit", messages: msgs, temperature: 0.3, maxOutputTokens: 200 }, signal()));
    expect(events.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta).join("")).toBe("Hello.");
    expect(events.at(-1)).toEqual({ type: "done", finishReason: "stop", model: "qwen3-0.6b-4bit" });
    expect(s.runs[0]).toEqual({ directory: "/models/qwen3-0.6b-4bit", family: "qwen3", messages: msgs, contextWindow: 8192, temperature: 0.3, maxOutputTokens: 200 });
  });

  it("Stop cancels the native run; errors and structured requests are reported", async () => {
    const s = scripted(() => {}); // never answers
    const p = new MlxProvider(config("llama-3.2-1b-instruct-4bit"), s.bridge, installed("/m"));
    const sig = signal();
    const run = collect(p.generate({ model: "x", messages: msgs }, sig));
    await new Promise((r) => setTimeout(r, 5));
    sig.abort();
    expect((await run).at(-1)).toMatchObject({ type: "done", finishReason: "cancelled" });
    expect(s.cancelled()).toBe(1);

    const failing = new MlxProvider(config("llama-3.2-1b-instruct-4bit"), scripted([{ type: "error", code: "context-overflow", retryable: false, message: "Too long." }]).bridge, installed("/m"));
    expect((await collect(failing.generate({ model: "x", messages: msgs }, signal()))).at(-1)).toMatchObject({ type: "error", error: { code: "context-overflow", message: "Too long." } });
    const structured = await collect(failing.generate({ model: "x", messages: msgs, responseSchema: { type: "string" } }, signal()));
    expect(structured).toEqual([{ type: "error", error: expect.objectContaining({ code: "unsupported" }) }]);
    const missing = await collect(new MlxProvider(config("qwen3-0.6b-4bit"), scripted([]).bridge, installed(null)).generate({ model: "x", messages: msgs }, signal()));
    expect(missing).toEqual([{ type: "error", error: expect.objectContaining({ code: "unavailable", message: expect.stringMatching(/Download it/) }) }]);
  });

  it("the thinking filter keeps text outside tags and holds back a split tag", () => {
    const f = thinkFilter();
    expect([f("a<"), f("think>b</th"), f("ink>c"), f("<"), f("x")].join("")).toBe("ac<x");
  });

  it("the catalog pins each model to a commit and lists sized, hashed files", () => {
    expect(MLX_CATALOG.map((m) => m.id)).toEqual(["qwen3-0.6b-4bit", "qwen3-1.7b-4bit", "qwen3.5-4b-4bit", "llama-3.2-1b-instruct-4bit"]);
    for (const m of MLX_CATALOG) {
      expect(m.revision).toMatch(/^[0-9a-f]{40}$/);
      for (const need of ["config.json", "model.safetensors", "tokenizer.json", "tokenizer_config.json"]) expect(m.files.map((f) => f.path)).toContain(need);
      for (const f of m.files) {
        expect(f.bytes).toBeGreaterThan(0);
        expect(f.sha256 ?? f.gitSha1).toMatch(f.sha256 ? /^[0-9a-f]{64}$/ : /^[0-9a-f]{40}$/);
        expect(mlxFileUrl(m, f)).toBe(`https://huggingface.co/${m.repo}/resolve/${m.revision}/${f.path}`);
      }
      // Small models fit the memory a free-Apple-ID app gets; a larger one says what it needs, so the app can warn.
      if (mlxDownloadBytes(m) >= 1_000_000_000) expect(m.runMemoryBytes).toBeGreaterThan(1_000_000_000);
      else expect(m.runMemoryBytes).toBeUndefined();
    }
  });
});
