/* egress-web only wires the platform's fetch into the shared gateway: the same policy and audit apply. */
import type { Settings } from "@fortress/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startStub } from "../../egress/test/stub-server.ts";
import { createBrowserEgress } from "../src/index.ts";

let stub: Awaited<ReturnType<typeof startStub>> | null = null;
afterEach(async () => { vi.restoreAllMocks(); await stub?.close(); stub = null; });

describe("browser egress", () => {
  it("sends through the global fetch with the gateway's safe options, and audits it", async () => {
    stub = await startStub();
    const spy = vi.spyOn(globalThis, "fetch");
    const audit: Record<string, unknown>[] = [];
    const egress = createBrowserEgress({ settings: async (): Promise<Settings> => ({ "network.local_network.enabled": true }), audit: async (d) => void audit.push(d) });
    const r = await egress.json({ url: `${stub.endpoint}/models?secret=1`, method: "GET", purpose: "test" });
    expect(r).toMatchObject({ ok: true, data: { object: "list" } });
    expect(spy).toHaveBeenCalledOnce();
    expect(spy.mock.calls[0]![1]).toMatchObject({ credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store" });
    expect(audit).toEqual([{ url: `${stub.endpoint}/models`, method: "GET", purpose: "test", locality: "local-network", outcome: "sent", status: 200 }]);
  });

  it("never calls fetch when the network switch is off", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const egress = createBrowserEgress({ settings: async () => ({}), audit: async () => {} });
    expect(await egress.json({ url: "http://127.0.0.1:9/v1/models", method: "GET", purpose: "test" })).toMatchObject({ ok: false, code: "policy-blocked" });
    expect(spy).not.toHaveBeenCalled();
  });
});
