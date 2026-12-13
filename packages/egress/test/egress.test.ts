/* Acceptance 12 and 13: the network switches decide, and every request is audited. */
import type { Settings } from "@fortress/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEgress, SseParser } from "../src/index.ts";
import { startStub } from "./stub-server.ts";

function setup(settings: Settings = {}, fetchImpl: typeof fetch = fetch) {
  const audit: Record<string, unknown>[] = [];
  const spy = vi.fn(fetchImpl);
  const egress = createEgress({ transport: spy, settings: async () => settings, audit: async (d) => void audit.push(d) });
  return { egress, audit, spy };
}

let stub: Awaited<ReturnType<typeof startStub>> | null = null;
afterEach(async () => { await stub?.close(); stub = null; });

describe("policy (acceptance 12)", () => {
  it("with local network off, a LAN request is blocked and fetch is never called", async () => {
    const { egress, audit, spy } = setup({});
    const r = await egress.json({ url: "http://192.168.1.20:1234/v1/models", method: "GET", purpose: "test" });
    expect(r).toMatchObject({ ok: false, code: "policy-blocked", locality: "local-network" });
    const s = await egress.sse({ url: "http://localhost:1234/v1/chat/completions", method: "POST", purpose: "test", body: {} });
    expect(s).toMatchObject({ ok: false, code: "policy-blocked" });
    expect(spy).not.toHaveBeenCalled();
    expect(audit).toEqual([
      { url: "http://192.168.1.20:1234/v1/models", method: "GET", purpose: "test", locality: "local-network", outcome: "blocked", error: "policy-blocked" },
      { url: "http://localhost:1234/v1/chat/completions", method: "POST", purpose: "test", locality: "local-network", outcome: "blocked", error: "policy-blocked" },
    ]);
  });

  it("local network on does not open the internet", async () => {
    const { egress, spy } = setup({ "network.local_network.enabled": true });
    const r = await egress.json({ url: "https://api.example.com/v1/models", method: "GET", purpose: "test" });
    expect(r).toMatchObject({ ok: false, code: "policy-blocked", locality: "internet" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("lookalike hosts are treated as internet", async () => {
    const { egress, spy } = setup({ "network.local_network.enabled": true });
    expect(await egress.json({ url: "http://localhost.evil.com/x", method: "GET", purpose: "t" })).toMatchObject({ code: "policy-blocked" });
    expect(await egress.json({ url: "http://192.168.1.1.nip.io/x", method: "GET", purpose: "t" })).toMatchObject({ code: "policy-blocked" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("reads the switches for every request, so turning one off applies at once", async () => {
    const settings: Settings = { "network.local_network.enabled": true };
    stub = await startStub();
    const { egress } = setup(settings);
    expect(await egress.json({ url: `${stub.endpoint}/models`, method: "GET", purpose: "t" })).toMatchObject({ ok: true });
    settings["network.local_network.enabled"] = false;
    expect(await egress.json({ url: `${stub.endpoint}/models`, method: "GET", purpose: "t" })).toMatchObject({ code: "policy-blocked" });
    expect(stub.requests).toHaveLength(1);
  });
});

describe("requests (acceptance 13)", () => {
  it("with local network on: JSON and a stream come back, and both are audited", async () => {
    stub = await startStub();
    const { egress, audit } = setup({ "network.local_network.enabled": true });
    const models = await egress.json({ url: `${stub.endpoint}/models?secret=1`, method: "GET", purpose: "provider:discover" });
    expect(models).toMatchObject({ ok: true, data: { data: [{ id: "qwen-test" }] } });

    const s = await egress.sse({ url: `${stub.endpoint}/chat/completions`, method: "POST", purpose: "provider:generate", body: { stream: true } });
    if (!s.ok) throw new Error(s.message);
    const data: string[] = [];
    for await (const m of s.messages) data.push(m.data);
    expect(data.at(-1)).toBe("[DONE]");
    expect(data).toHaveLength(5);
    expect(stub.requests[1]!.body).toEqual({ stream: true });
    expect(stub.requests[1]!.headers.cookie).toBeUndefined();

    expect(audit).toEqual([
      { url: `${stub.endpoint}/models`, method: "GET", purpose: "provider:discover", locality: "local-network", outcome: "sent", status: 200 },
      { url: `${stub.endpoint}/chat/completions`, method: "POST", purpose: "provider:generate", locality: "local-network", outcome: "sent", status: 200 },
    ]);
    expect(JSON.stringify(audit)).not.toContain("secret");
  });

  it("refuses to follow a redirect (it could leave the approved network)", async () => {
    stub = await startStub({ redirectTo: "https://example.com/" });
    const { egress, audit } = setup({ "network.local_network.enabled": true });
    const r = await egress.json({ url: `${stub.endpoint}/models`, method: "GET", purpose: "t" });
    expect(r).toMatchObject({ ok: false, code: "network" });
    expect(audit[0]).toMatchObject({ outcome: "failed" });
  });

  it("reports HTTP errors, unreachable servers and timeouts", async () => {
    stub = await startStub({ status: 503 });
    const { egress } = setup({ "network.local_network.enabled": true });
    expect(await egress.json({ url: `${stub.endpoint}/models`, method: "GET", purpose: "t" })).toMatchObject({ code: "http", status: 503 });
    expect(await egress.json({ url: "http://127.0.0.1:9/none", method: "GET", purpose: "t" })).toMatchObject({ code: "network" });
    const hang = setup({ "network.local_network.enabled": true }, (_u, init) => new Promise((_r, rej) => init!.signal!.addEventListener("abort", () => rej(new Error("aborted")))));
    expect(await hang.egress.json({ url: "http://127.0.0.1:1/x", method: "GET", purpose: "t", timeoutMs: 20 })).toMatchObject({ code: "timeout" });
  });

  it("cancelling mid-stream closes the connection", async () => {
    stub = await startStub({ pieces: Array.from({ length: 50 }, (_, i) => `p${i} `), pieceDelayMs: 10 });
    const { egress } = setup({ "network.local_network.enabled": true });
    const controller = new AbortController();
    const s = await egress.sse({ url: `${stub.endpoint}/chat/completions`, method: "POST", purpose: "t", body: {}, signal: controller.signal });
    if (!s.ok) throw new Error(s.message);
    let n = 0;
    for await (const _ of s.messages) if (++n === 3) controller.abort();
    expect(n).toBeLessThan(10);
    await new Promise((r) => setTimeout(r, 50));
    expect(stub.closedEarly()).toBe(true);
  });
});

describe("SSE parser", () => {
  it("handles split chunks, CRLF, comments, multi-line data and event names", () => {
    const p = new SseParser();
    expect(p.push(": keep-alive\r\nda")).toEqual([]);
    expect(p.push("ta: one\r\ndata: two\r")).toEqual([]);
    expect(p.push("\n\r\nevent: x\ndata:three\n\n")).toEqual([{ event: "message", data: "one\ntwo" }, { event: "x", data: "three" }]);
    expect(p.push("data: tail")).toEqual([]);
    expect(p.end()).toEqual([{ event: "message", data: "tail" }]);
  });
});
