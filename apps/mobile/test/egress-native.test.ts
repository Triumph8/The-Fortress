/* The iPhone's network wiring hands requests to Expo's fetch, only after the shared gateway has
   checked the user's switches, and with cookies off and redirects refused. */
import { describe, expect, it, jest } from "@jest/globals";
import { NETWORK_SETTINGS } from "@fortress/core";

const mockFetch = jest.fn(async (_url: string, _init: unknown) => ({
  ok: true, status: 200, text: async () => "{}", json: async () => ({ data: [] }), body: null,
}));
jest.mock("expo/fetch", () => ({ fetch: (url: string, init: unknown) => mockFetch(url, init) }));

describe("egress-native", () => {
  it("blocks while the switch is off, then sends through Expo's fetch with cookies and redirects off", async () => {
    const { createNativeEgress } = (require("@fortress/egress-native") as typeof import("@fortress/egress-native"));
    let lan = false;
    const audit: Record<string, unknown>[] = [];
    const egress = createNativeEgress({
      settings: async () => ({ [NETWORK_SETTINGS.localNetwork]: lan }),
      audit: async (d) => void audit.push(d),
    });
    const req = { url: "http://192.168.1.20:1234/v1/models", method: "GET" as const, purpose: "discover" };
    expect(await egress.json(req)).toMatchObject({ ok: false, code: "policy-blocked" });
    expect(mockFetch).not.toHaveBeenCalled();

    lan = true;
    expect(await egress.json(req)).toMatchObject({ ok: true });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0]![1]).toMatchObject({ method: "GET", credentials: "omit", redirect: "error" });
    expect(audit.map((a) => a.outcome)).toEqual(["blocked", "sent"]);
  });

  it("records which text decoder streamed replies use", () => {
    const { createNativeEgress, textDecoding } = (require("@fortress/egress-native") as typeof import("@fortress/egress-native"));
    createNativeEgress({ settings: async () => ({}), audit: async () => {} });
    expect(textDecoding()).toBe(typeof TextDecoder === "function" ? "engine" : "app");
  });

  it("keeps the engine's own TextDecoder when there is one", async () => {
    const { Utf8Decoder } = (require("@fortress/egress-native") as typeof import("@fortress/egress-native"));
    expect(globalThis.TextDecoder).not.toBe(Utf8Decoder);
  });
});
