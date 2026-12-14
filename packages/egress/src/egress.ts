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
  /* "error": a redirect could lead somewhere other than what was approved. "manual" (downloads from
     the internet only): the 3xx answer comes back, and the gateway checks the next hop itself. */
  redirect: "error" | "manual";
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

const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;

export function createEgress(deps: EgressDeps): Egress {
  async function open(
    req: EgressRequest, accept: string, opts: { download?: boolean } = {},
  ): Promise<{ ok: true; response: TransportResponse; locality: Locality; done: () => void; touch: () => void } | { ok: "redirect"; to: string } | EgressFailure> {
    const locality = classifyEndpoint(req.url);
    const manual = opts.download === true && locality === "internet";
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
    const limit = req.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    let timer = setTimeout(() => { timedOut = true; controller.abort(); }, limit);
    /* Downloads: the limit is on silence, so each chunk restarts it. */
    const touch = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { timedOut = true; controller.abort(); }, limit);
    };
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
        redirect: manual ? "manual" : "error",
        referrerPolicy: "no-referrer",
        cache: "no-store",
      });
    } catch {
      done();
      if (timedOut) return fail("timeout", "The server did not answer in time.");
      if (req.signal?.aborted) return fail("cancelled", "Cancelled.");
      return fail("network", "Could not reach the server.");
    }
    const location = manual && REDIRECT_STATUS.has(response.status) ? response.headers?.get("location") : null;
    if (location) {
      done();
      const origin = /^https?:\/\/[^/?#]+/i.exec(req.url)?.[0];
      const to = /^https?:\/\//i.test(location) ? location : location.startsWith("/") && !location.startsWith("//") && origin ? origin + location : null;
      if (!to) return fail("bad-response", "The server redirected to an address that is not valid.", response.status);
      await deps.audit({ ...base, outcome: "redirected", status: response.status, to: redact(to) });
      return { ok: "redirect", to };
    }
    if (!response.ok) {
      done();
      const text = await response.text().catch(() => "");
      return fail("http", `The server answered ${response.status}${text ? `: ${text.slice(0, 200)}` : ""}`, response.status);
    }
    await deps.audit({ ...base, outcome: "sent", status: response.status });
    return { ok: true, response, locality, done, touch };
  }

  /* Everything but downloads: redirects are refused by the transport, so open never returns one. */
  async function plain(req: EgressRequest, accept: string) {
    const r = await open(req, accept);
    if (r.ok === "redirect") throw new Error("unreachable: a redirect outside a download");
    return r;
  }

  return {
    async download(req, sink) {
      /* Hugging Face answers large files with a redirect to its file servers. Each hop is checked
         like a new request, and must stay on the internet over HTTPS: a redirect must never carry
         a request into the home network (where the Local network switch would be bypassed) or
         onto plain HTTP. */
      let r = await open(req, "*/*", { download: true });
      for (let hops = 0; r.ok === "redirect"; hops++) {
        const to = r.to;
        const locality = classifyEndpoint(to);
        if (hops >= MAX_REDIRECTS) {
          return { ok: false, code: "bad-response", message: "The server redirected too many times.", locality };
        }
        if (locality !== "internet" || !to.startsWith("https://")) {
          await deps.audit({ url: redact(to), method: req.method, purpose: req.purpose, locality, outcome: "blocked", error: "policy-blocked" });
          return { ok: false, code: "policy-blocked", message: "The download redirected away from the internet or off HTTPS, so it was not followed.", locality };
        }
        r = await open({ ...req, url: to }, "*/*", { download: true });
      }
      if (!r.ok) return r;
      const { response, locality, done, touch } = r;
      if (!response.body) {
        done();
        return { ok: false, code: "bad-response", message: "The server sent no data.", locality };
      }
      const reader = response.body.getReader();
      let bytes = 0;
      try {
        for (;;) {
          const { value, done: end } = await reader.read();
          if (end) break;
          if (!value?.length) continue;
          touch();
          await sink.write(value);
          bytes += value.length;
          sink.progress?.(bytes);
        }
        return { ok: true, bytes };
      } catch {
        reader.cancel().catch(() => {});
        if (req.signal?.aborted) return { ok: false, code: "cancelled", message: "Cancelled.", locality };
        return { ok: false, code: "network", message: `The download stopped after ${bytes} bytes.`, locality };
      } finally {
        done();
      }
    },

    async json(req) {
      const r = await plain(req, "application/json");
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
      const r = await plain(req, "text/event-stream");
      if (!r.ok) return r;
      if (!r.response.body) {
        r.done();
        return { ok: false, code: "bad-response", message: "The server sent no stream.", locality: r.locality };
      }
      return { ok: true, messages: streamOf(r.response.body, r.done) };
    },

    async exchange(req): Promise<EgressExchange | EgressFailure> {
      const r = await plain(req, "application/json, text/event-stream");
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
