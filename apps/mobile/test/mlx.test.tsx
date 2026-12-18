/* MLX models on the iPhone (M6b): downloading through the gateway only when asked, checking every
   file, continuing a stopped download, deleting, the Settings section, and the bridge to the module. */
import { createHash } from "node:crypto";
import { describe, expect, it } from "@jest/globals";
import type { Settings } from "@fortress/core";
import { createEgress, type Transport } from "@fortress/egress";
import { buildProvider, type MlxBridge, type MlxCatalogModel, type MlxEvent, type MlxRequest } from "@fortress/providers";
import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { bridgeOver } from "../src/mlx.ts";
import { gitBlobSha1, MlxModels, type ModelFs, sha1 } from "../src/mlx-models.ts";
import { SettingsScreen } from "../src/views/Settings.tsx";
import { mount } from "./harness.tsx";

const enc = (s: string) => new TextEncoder().encode(s);
const WEIGHTS = enc("weights ".repeat(64));
const CONFIG = enc('{"model_type":"tiny"}');
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const gitSha = (b: Uint8Array) => createHash("sha1").update(Buffer.concat([Buffer.from(`blob ${b.length}\0`), Buffer.from(b)])).digest("hex");

const TINY: MlxCatalogModel = {
  id: "tiny", title: "Tiny test model", repo: "test/tiny", revision: "abc123", license: "MIT", family: "qwen3", contextWindow: 2048, note: "For tests.",
  files: [
    { path: "config.json", bytes: CONFIG.length, gitSha1: gitSha(CONFIG) },
    { path: "model.safetensors", bytes: WEIGHTS.length, sha256: sha256(WEIGHTS) },
  ],
};
const SERVED: Record<string, Uint8Array> = {
  "https://huggingface.co/test/tiny/resolve/abc123/config.json": CONFIG,
  "https://huggingface.co/test/tiny/resolve/abc123/model.safetensors": WEIGHTS,
};

/* Files in memory, laid out like the app's documents folder. */
function memoryFs(free: number | null = 10 * 1024 ** 3) {
  const files = new Map<string, Uint8Array>();
  const excluded: string[] = [];
  const fs: ModelFs & { files: typeof files; excluded: string[] } = {
    files, excluded,
    dir: (id) => `/docs/mlx-models/${id}`,
    async ensureDir() {},
    async size(p) { return files.get(p)?.length ?? null; },
    async sha256(p) { return sha256(files.get(p)!); },
    async readBytes(p) { return files.get(p)!; },
    async readText(p) { const b = files.get(p); return b ? new TextDecoder().decode(b) : null; },
    async writeText(p, t) { files.set(p, enc(t)); },
    async create(p) {
      files.set(p, new Uint8Array());
      return {
        async write(c) { const old = files.get(p)!; const n = new Uint8Array(old.length + c.length); n.set(old); n.set(c, old.length); files.set(p, n); },
        async close() {},
      };
    },
    async move(a, b) { files.set(b, files.get(a)!); files.delete(a); },
    async remove(p) { for (const k of [...files.keys()]) if (k === p || k.startsWith(`${p}/`)) files.delete(k); },
    async freeBytes() { return free; },
    async excludeFromBackup(p) { excluded.push(p); },
  };
  return fs;
}

/* Serves SERVED in two chunks per file, or `override` bytes; records what was asked for. */
function hub(override: Record<string, Uint8Array> = {}) {
  const asked: string[] = [];
  const transport: Transport = async (url) => {
    asked.push(url);
    const bytes = override[url] ?? SERVED[url];
    if (!bytes) return { ok: false, status: 404, text: async () => "", json: async () => null, body: null };
    const parts = [bytes.slice(0, 5), bytes.slice(5)];
    let i = 0;
    return {
      ok: true, status: 200, url, text: async () => "", json: async () => null,
      body: { getReader: () => ({ read: async () => (i < parts.length ? { done: false, value: parts[i++]! } : { done: true, value: undefined }), cancel: async () => {} }) },
    } as never;
  };
  return { asked, transport };
}

function manager(settings: Settings, transport: Transport, fs = memoryFs()) {
  const audit: Record<string, unknown>[] = [];
  const egress = createEgress({ transport, settings: async () => settings, audit: async (d) => void audit.push({ egress: d.url }) });
  const models = new MlxModels({ egress, fs, audit: async (d) => void audit.push(d), catalog: [TINY] });
  return { models, fs, audit };
}

const INTERNET = { "network.internet.enabled": true };

describe("hashes", () => {
  it("SHA-1 and Git blob ids match the standard values", () => {
    expect(sha1(enc("abc"))).toBe("a9993e364706816aba3e25717850c26c9cd0d89d");
    expect(sha1(enc(""))).toBe("da39a3ee5e6b4b0d3255bfef95601890afd80709");
    expect(sha1(enc("a".repeat(1000)))).toBe(createHash("sha1").update("a".repeat(1000)).digest("hex"));
    expect(gitBlobSha1(enc("hello\n"))).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
  });
});

describe("downloading models (M6b)", () => {
  it("with Internet off nothing is fetched", async () => {
    const { asked, transport } = hub();
    const { models } = manager({}, transport);
    expect(await models.download("tiny")).toMatchObject({ ok: false, code: "policy-blocked" });
    expect(asked).toEqual([]);
    expect(await models.directory("tiny")).toBeNull();
  });

  it("downloads each pinned file, checks it, keeps it out of backups, and only then is the model ready", async () => {
    const { asked, transport } = hub();
    const { models, fs, audit } = manager(INTERNET, transport);
    const progress: number[] = [];
    expect(await models.download("tiny", { progress: (d) => void progress.push(d) })).toEqual({ ok: true });
    expect(asked).toEqual(Object.keys(SERVED));
    expect(progress.at(-1)).toBe(CONFIG.length + WEIGHTS.length);
    expect(fs.excluded).toEqual(["/docs/mlx-models/tiny"]);
    expect(await models.directory("tiny")).toBe("/docs/mlx-models/tiny");
    expect((await models.list())[0]).toMatchObject({ state: "ready", bytesOnDisk: CONFIG.length + WEIGHTS.length });
    expect(audit.map((a) => a.action ?? "egress")).toEqual(["mlx-download-started", "egress", "egress", "mlx-model-ready"]);
  });

  it("a file that does not match its hash is deleted and the model is not ready; good files are kept for next time", async () => {
    const bad = enc("weights ".repeat(63) + "evil!!!!");
    const first = hub({ "https://huggingface.co/test/tiny/resolve/abc123/model.safetensors": bad });
    const fs = memoryFs();
    const one = manager(INTERNET, first.transport, fs);
    expect(await one.models.download("tiny")).toMatchObject({ ok: false, code: "mismatch" });
    expect([...fs.files.keys()]).toEqual(["/docs/mlx-models/tiny/config.json"]);
    expect(await one.models.directory("tiny")).toBeNull();
    expect((await one.models.list())[0]!.state).toBe("partial");

    const second = hub();
    const two = manager(INTERNET, second.transport, fs);
    expect(await two.models.download("tiny")).toEqual({ ok: true });
    expect(second.asked).toEqual(["https://huggingface.co/test/tiny/resolve/abc123/model.safetensors"]);
  });

  it("refuses when the phone lacks room, and Stop ends a download", async () => {
    const { asked, transport } = hub();
    expect(await manager(INTERNET, transport, memoryFs(1024)).models.download("tiny")).toMatchObject({ ok: false, code: "no-space" });
    expect(asked).toEqual([]);

    const { models, fs } = manager(INTERNET, transport);
    const run = models.start("tiny");
    expect(models.job("tiny")).not.toBeNull();
    models.stop("tiny");
    const r = await run;
    expect(r.ok).toBe(false);
    expect(models.job("tiny")).toBeNull();
    expect([...fs.files.keys()].some((k) => k.endsWith(".part"))).toBe(false);
  });

  it("deleting removes the folder", async () => {
    const { transport } = hub();
    const { models, fs } = manager(INTERNET, transport);
    await models.download("tiny");
    await models.remove("tiny");
    expect(fs.files.size).toBe(0);
    expect((await models.list())[0]!.state).toBe("absent");
  });
});

function scriptedBridge(reply = "Hello from MLX.") {
  const requests: MlxRequest[] = [];
  const bridge: MlxBridge = {
    status: async () => ({ availability: "available", memoryBytes: 3 * 1024 ** 3 }),
    run(req, onEvent: (e: MlxEvent) => void) {
      requests.push(req);
      queueMicrotask(() => {
        onEvent({ type: "text", delta: reply });
        onEvent({ type: "done", finishReason: "stop" });
      });
      return { cancel() {} };
    },
  };
  return { bridge, requests };
}

describe("Settings → On-device models", () => {
  it("download asks first with the size, then the model can be used for chats and deleted", async () => {
    const { transport } = hub();
    const { bridge, requests } = scriptedBridge();
    const fs = memoryFs();
    const { runtime } = await mount(<SettingsScreen />, { transport: transport as never, settings: INTERNET, mlx: { bridge, fs, catalog: [TINY] } });
    const card = await screen.findByLabelText("Tiny test model", {}, { timeout: 5000 });
    expect(within(card).getByText("MIT")).toBeTruthy();

    await fireEvent.press(within(card).getByLabelText("Download Tiny test model"));
    expect(within(card).getByText(/from huggingface\.co \(test\/tiny\) over the internet/)).toBeTruthy();
    await fireEvent.press(within(card).getByLabelText("Confirm download of Tiny test model"));
    await within(card).findByText("On this iPhone", {}, { timeout: 5000 });

    await fireEvent.press(within(card).getByLabelText("Use Tiny test model for chats"));
    await waitFor(async () => {
      const providers = await runtime.providers();
      expect(providers.map((p) => [p.config.kind, p.config.options.model, p.status.availability])).toEqual([["mlx", "tiny", "available"]]);
    });

    // The provider runs on the phone, through the bridge, with the model's folder.
    const [config] = await runtime.store.listProviderConfigs();
    const provider = buildProvider(config!, { egress: runtime.egress, mlx: { bridge, installed: runtime.mlxModels! } })!;
    let text = "";
    for await (const e of provider.generate({ model: "tiny", messages: [{ role: "user", content: "Hi" }] }, new AbortController().signal)) if (e.type === "text") text += e.delta;
    expect(text).toBe("Hello from MLX.");
    expect(requests[0]).toMatchObject({ directory: "/docs/mlx-models/tiny", family: "qwen3", contextWindow: 2048 });

    await fireEvent.press(within(card).getByLabelText("Delete Tiny test model…"));
    await fireEvent.press(within(card).getByLabelText("Delete Tiny test model"));
    await waitFor(() => expect(fs.files.size).toBe(0));
  });

  it("with Internet off there is no Download button, only the way to allow it", async () => {
    const { bridge } = scriptedBridge();
    await mount(<SettingsScreen />, { mlx: { bridge, fs: memoryFs(), catalog: [TINY] } });
    const card = await screen.findByLabelText("Tiny test model", {}, { timeout: 5000 });
    expect(within(card).queryByLabelText("Download Tiny test model")).toBeNull();
    expect(within(card).getByText("Switch on Internet in Network above to download.")).toBeTruthy();
  });

  it("a model that needs more memory than iOS reports free says so before downloading", async () => {
    const { bridge } = scriptedBridge(); // reports 3 GB free
    const big: MlxCatalogModel = { ...TINY, id: "big", title: "Big test model", runMemoryBytes: 4 * 1024 ** 3 };
    const roomy: MlxCatalogModel = { ...TINY, id: "roomy", title: "Roomy test model", runMemoryBytes: 2 * 1024 ** 3 };
    await mount(<SettingsScreen />, { settings: INTERNET, mlx: { bridge, fs: memoryFs(), catalog: [big, roomy] } });
    const card = await screen.findByLabelText("Big test model", {}, { timeout: 5000 });
    expect(within(card).getByText(/May not fit: it needs about 4,096 MB of memory, and iOS reports 3,072 MB free/)).toBeTruthy();
    expect(within(screen.getByLabelText("Roomy test model")).queryByText(/May not fit/)).toBeNull();
  });

  it("builds without MLX show no section", async () => {
    await mount(<SettingsScreen />);
    await screen.findByText("AI providers", {}, { timeout: 5000 });
    expect(screen.queryByText("On-device models")).toBeNull();
  });
});

describe("the bridge to the native module", () => {
  it("routes each request's events by id and stops listening after done", () => {
    let listener: ((e: MlxEvent & { id: string }) => void) | null = null;
    const started: string[] = [];
    const cancelled: string[] = [];
    const bridge = bridgeOver({
      addListener: (_e, l) => { listener = l; return { remove() {} }; },
      status: async () => ({ availability: "unavailable", reason: "simulator" }),
      start: (id) => void started.push(id),
      cancel: (id) => void cancelled.push(id),
    });
    const got: MlxEvent[] = [];
    const run = bridge.run({ directory: "/x", family: "llama", messages: [], contextWindow: 10 }, (e) => void got.push(e));
    const id = started[0]!;
    listener!({ id, type: "text", delta: "a" });
    listener!({ id: "other", type: "text", delta: "zzz" });
    listener!({ id, type: "done", finishReason: "stop" });
    run.cancel(); // already finished: nothing to cancel
    expect(got).toEqual([{ type: "text", delta: "a" }, { type: "done", finishReason: "stop" }]);
    expect(cancelled).toEqual([]);
  });
});
