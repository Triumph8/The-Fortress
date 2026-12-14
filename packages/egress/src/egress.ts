/* The network gateway shared by every platform. Every request is classified from its own URL,
   checked against the user's network switches, and written to the audit log, and only then handed
   to the platform's transport. This module never names a network API itself (enforced by
   scripts/check-architecture.mjs): egress-web passes the browser's fetch, egress-native the phone's. */

import {
  checkPolicy, classifyEndpoint, type CancelSignal, type Egress, type EgressFailure, type EgressRequest,
  type EgressExchange, EXTRA_HEADERS, type Locality, type Settings, type SseMessage,
} from "@fortress/core";
import { SseParser } from "./sse.ts";

/* The subset of fetch the gateway uses. The browser's and React Native's fetch both satisfy it. */
export interface TransportInit {
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
  signal: AbortSignal;
  credentials: "omit";
  redirect: "error"; // a redirect could lead somewhere less local than what was approved
  referrerPolicy: "no-referrer";
  cache: "no-store";
}
export interface TransportResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
  json(): Promise<unknown>;
  body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void> } } | null;
  /* Response headers; only `exchange` reads them. */
  headers?: { get(name: string): string | null };
}
export type Transport = (url: string, init: TransportInit) => Promise<TransportResponse>;

export interface EgressDeps {
  transport: Transport;
  /* Read fresh for every request, so a switch turned off applies immediately. */
  settings: () => Promise<Settings>;
  audit: (detail: Record<string, unknown>) => Promise<void>;
}

const DEFAULT_TIMEOUT_MS = 15_000;

/* What the audit log records: never the query string or body (may hold private text). */
const redact = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    return "(invalid URL)";
  }
};

const extraHeaders = (h: Record<string, string> | undefined) =>
  Object.fromEntries(Object.entries(h ?? {}).filter(([k]) => (EXTRA_HEADERS as readonly string[]).includes(k.toLowerCase())).map(([k, v]) => [k.toLowerCase(), v]));

/* The events of a streamed body; `release` runs when it ends or the consumer stops. */
async function* streamOf(body: NonNullable<TransportResponse["body"]>, release: () => void): AsyncGenerator<SseMessage> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) yield* parser.push(decoder.decode(value, { stream: true }));
    }
    yield* parser.push(decoder.decode());
    yield* parser.end();
  } catch {
    // aborted or connection dropped: the consumer sees the stream end
  } finally {
    release();
    reader.cancel().catch(() => {});
  }
}

export function createEgress(deps: EgressDeps): Egress {
  async function open(req: EgressRequest, accept: string): Promise<{ ok: true; response: TransportResponse; locality: Locality; done: () => void } | EgressFailure> {
    const locality = classifyEndpoint(req.url);
    const base = { url: redact(req.url), method: req.method, purpose: req.purpose, locality };
    const fail = async (code: EgressFailure["code"], message: string, status?: number): Promise<EgressFailure> => {
      await deps.audit({ ...base, outcome: code === "policy-blocked" ? "blocked" : "failed", error: code, ...(status ? { status } : {}) });
      return { ok: false, code, message, locality, ...(status ? { status } : {}) };
    };

    const decision = checkPolicy(locality, await deps.settings());
    if (!decision.allowed) {
      const which = decision.reason === "local-network-disabled" ? "Local network" : "Internet";
      return fail("policy-blocked", `${which} access is switched off in Settings → Network.`);
    }
    if (req.signal?.aborted) return fail("cancelled", "Cancelled.");

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, req.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const onAbort = () => controller.abort();
    req.signal?.addEventListener("abort", onAbort, { once: true });
    const done = () => {
      clearTimeout(timer);
      req.signal?.removeEventListener("abort", onAbort);
    };

    let response: TransportResponse;
    try {
      response = await deps.transport(req.url, {
        method: req.method,
        headers: { ...extraHeaders(req.headers), accept, ...(req.body !== undefined ? { "content-type": "application/json" } : {}) },
        ...(req.body !== undefined ? { body: JSON.stringify(req.body) } : {}),
        signal: controller.signal,
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        cache: "no-store",
      });
    } catch {
      done();
      if (timedOut) return fail("timeout", "The server did not answer in time.");
      if (req.signal?.aborted) return fail("cancelled", "Cancelled.");
      return fail("network", "Could not reach the server.");
    }
    if (!response.ok) {
      done();
      const text = await response.text().catch(() => "");
      return fail("http", `The server answered ${response.status}${text ? `: ${text.slice(0, 200)}` : ""}`, response.status);
    }
    await deps.audit({ ...base, outcome: "sent", status: response.status });
    return { ok: true, response, locality, done };
  }

  return {
    async json(req) {
      const r = await open(req, "application/json");
      if (!r.ok) return r;
      const { response, locality, done } = r;
      try {
        return { ok: true, data: await response.json() };
      } catch {
        return { ok: false, code: "bad-response", message: "The server's answer was not valid JSON.", locality };
      } finally {
        done();
      }
    },

    async sse(req) {
      const r = await open(req, "text/event-stream");
      if (!r.ok) return r;
      if (!r.response.body) {
        r.done();
        return { ok: false, code: "bad-response", message: "The server sent no stream.", locality: r.locality };
      }
      return { ok: true, messages: streamOf(r.response.body, r.done) };
    },

    async exchange(req): Promise<EgressExchange | EgressFailure> {
      const r = await open(req, "application/json, text/event-stream");
      if (!r.ok) return r;
      const { response, locality, done } = r;
      const header = (name: string) => response.headers?.get(name) ?? null;
      const type = (header("content-type") ?? "").toLowerCase();
      if (type.startsWith("text/event-stream")) {
        if (!response.body) {
          done();
          return { ok: false, code: "bad-response", message: "The server sent no stream.", locality };
        }
        return { ok: true, status: response.status, header, kind: "stream", messages: streamOf(response.body, done) };
      }
      try {
        const text = await response.text();
        if (!text.trim()) return { ok: true, status: response.status, header, kind: "empty" };
        return { ok: true, status: response.status, header, kind: "json", data: JSON.parse(text) };
      } catch {
        return { ok: false, code: "bad-response", message: "The server's answer was not valid JSON.", locality };
      } finally {
        done();
      }
    },
  };
}

export type { CancelSignal };
