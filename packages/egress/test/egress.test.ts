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

describe("downloads (M6b model files)", () => {
  const body = (chunks: Uint8Array[], failAfter?: number) => {
    let i = 0;
    return {
      getReader: () => ({
        read: async () => {
          if (failAfter !== undefined && i === failAfter) throw new Error("connection reset");
          return i < chunks.length ? { done: false, value: chunks[i++] } : { done: true };
        },
        cancel: async () => {},
      }),
    };
  };
  const fakeFetch = (resp: Record<string, unknown>) => vi.fn(async () => ({ ok: true, status: 200, text: async () => "", json: async () => null, ...resp })) as unknown as typeof fetch;

  const redirectTo = (location: string, status = 302) => ({ ok: false, status, headers: { get: (n: string) => (n === "location" ? location : null) }, text: async () => "", json: async () => null, body: null });
  /* Answers in turn: the first URL redirects, the next serves the file. */
  const sequence = (...answers: Record<string, unknown>[]) => {
    let i = 0;
    return vi.fn(async () => answers[Math.min(i++, answers.length - 1)]) as unknown as typeof fetch;
  };

  it("internet downloads follow each redirect hop themselves, audit it, and stream to the sink", async () => {
    const transport = sequence(redirectTo("https://cdn.example.net/blob/abc?sig=secret"), { ok: true, status: 200, body: body([new Uint8Array([1, 2]), new Uint8Array([3])]) });
    const { egress, audit, spy } = setup({ "network.internet.enabled": true }, transport);
    const got: number[] = [];
    const progress: number[] = [];
    const r = await egress.download({ url: "https://huggingface.co/x/resolve/abc/model.safetensors", method: "GET", purpose: "mlx:download" },
      { write: async (c) => void got.push(...c), progress: (n) => void progress.push(n) });
    expect(r).toEqual({ ok: true, bytes: 3 });
    expect(got).toEqual([1, 2, 3]);
    expect(progress).toEqual([2, 3]);
    expect(spy.mock.calls.map((c) => [c[0], (c[1] as RequestInit).redirect, (c[1] as RequestInit).credentials])).toEqual([
      ["https://huggingface.co/x/resolve/abc/model.safetensors", "manual", "omit"],
      ["https://cdn.example.net/blob/abc?sig=secret", "manual", "omit"],
    ]);
    expect(audit).toEqual([
      { url: "https://huggingface.co/x/resolve/abc/model.safetensors", method: "GET", purpose: "mlx:download", locality: "internet", outcome: "redirected", status: 302, to: "https://cdn.example.net/blob/abc" },
      { url: "https://cdn.example.net/blob/abc", method: "GET", purpose: "mlx:download", locality: "internet", outcome: "sent", status: 200 },
    ]);
  });

  it("a redirect into the home network, onto plain HTTP, or in a loop is not followed", async () => {
    for (const [to, code] of [["http://192.168.1.1/admin", "policy-blocked"], ["http://cdn.example.net/f", "policy-blocked"], ["https://localhost/f", "policy-blocked"]] as const) {
      // Local network is on: the redirect must still not reach it.
      const { egress, spy, audit } = setup({ "network.internet.enabled": true, "network.local_network.enabled": true }, sequence(redirectTo(to)));
      expect(await egress.download({ url: "https://huggingface.co/f", method: "GET", purpose: "t" }, { write: async () => {} })).toMatchObject({ ok: false, code });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(audit.at(-1)).toMatchObject({ outcome: "blocked", error: "policy-blocked" });
    }
    const loop = setup({ "network.internet.enabled": true }, sequence(redirectTo("https://huggingface.co/f")));
    expect(await loop.egress.download({ url: "https://huggingface.co/f", method: "GET", purpose: "t" }, { write: async () => {} }))
      .toMatchObject({ ok: false, message: "The server redirected too many times." });
    expect(loop.spy).toHaveBeenCalledTimes(6);
  });

  it("is blocked with Internet off; local downloads still refuse redirects; a dropped connection is reported", async () => {
    const off = setup({});
    expect(await off.egress.download({ url: "https://huggingface.co/f", method: "GET", purpose: "t" }, { write: async () => {} })).toMatchObject({ ok: false, code: "policy-blocked" });
    expect(off.spy).not.toHaveBeenCalled();

    const lan = setup({ "network.local_network.enabled": true }, fakeFetch({ body: body([new Uint8Array([9])]) }));
    expect(await lan.egress.download({ url: "http://192.168.1.20/f", method: "GET", purpose: "t" }, { write: async () => {} })).toEqual({ ok: true, bytes: 1 });
    expect(lan.spy.mock.calls[0]![1]).toMatchObject({ redirect: "error" });

    const cut = setup({ "network.internet.enabled": true }, fakeFetch({ body: body([new Uint8Array([1]), new Uint8Array([2])], 1) }));
    expect(await cut.egress.download({ url: "https://huggingface.co/f", method: "GET", purpose: "t" }, { write: async () => {} }))
      .toMatchObject({ ok: false, code: "network", message: "The download stopped after 1 bytes." });
  });

  it("the time limit is on silence, not on the whole download", async () => {
    vi.useFakeTimers();
    try {
      let n = 0;
      const slow = { getReader: () => ({ read: () => new Promise<{ done: boolean; value?: Uint8Array }>((res) => setTimeout(() => res(n++ < 3 ? { done: false, value: new Uint8Array([n]) } : { done: true }), 80)), cancel: async () => {} }) };
      const { egress } = setup({ "network.internet.enabled": true }, fakeFetch({ body: slow }));
      const r = egress.download({ url: "https://huggingface.co/f", method: "GET", purpose: "t", timeoutMs: 100 }, { write: async () => {} });
      await vi.advanceTimersByTimeAsync(400); // 320 ms in total, but never 100 ms of silence
      expect(await r).toEqual({ ok: true, bytes: 3 });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("download redirects: the Location header", () => {
  it("a path on the same server is followed; a protocol-relative or other form is refused", async () => {
    const answers = (loc: string) => {
      let i = 0;
      return vi.fn(async () => (i++ === 0
        ? { ok: false, status: 302, headers: { get: (n: string) => (n === "location" ? loc : null) }, text: async (): Promise<string> => "", json: async (): Promise<unknown> => null, body: null }
        : { ok: true, status: 200, text: async (): Promise<string> => "", json: async (): Promise<unknown> => null, body: { getReader: () => ({ read: async () => ({ done: true }), cancel: async () => {} }) } })) as unknown as typeof fetch;
    };
    const same = setup({ "network.internet.enabled": true }, answers("/blob/1"));
    expect(await same.egress.download({ url: "https://huggingface.co/a/b", method: "GET", purpose: "t" }, { write: async () => {} })).toEqual({ ok: true, bytes: 0 });
    expect(same.spy.mock.calls[1]![0]).toBe("https://huggingface.co/blob/1");
    for (const loc of ["//evil.example/x", "blob/1"]) {
      const bad = setup({ "network.internet.enabled": true }, answers(loc));
      expect(await bad.egress.download({ url: "https://huggingface.co/a/b", method: "GET", purpose: "t" }, { write: async () => {} })).toMatchObject({ ok: false, code: "bad-response" });
      expect(bad.spy).toHaveBeenCalledTimes(1);
    }
  });
});
