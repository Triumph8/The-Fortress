/* The only module in the web app allowed to use the network (enforced by
   scripts/check-architecture.mjs). Every request is classified from its own URL,
   checked against the user's network switches, and written to the audit log. */

import {
  checkPolicy, classifyEndpoint, type CancelSignal, type Egress, type EgressFailure, type EgressRequest,
  type Locality, type Settings, type SseMessage,
} from "@fortress/core";
import { SseParser } from "./sse.ts";

export interface EgressDeps {
  fetch: typeof globalThis.fetch;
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

export function createEgress(deps: EgressDeps): Egress {
  async function open(req: EgressRequest, accept: string): Promise<{ ok: true; response: Response; locality: Locality; done: () => void } | EgressFailure> {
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

    let response: Response;
    try {
      response = await deps.fetch(req.url, {
        method: req.method,
        headers: { accept, ...(req.body !== undefined ? { "content-type": "application/json" } : {}) },
        ...(req.body !== undefined ? { body: JSON.stringify(req.body) } : {}),
        signal: controller.signal,
        credentials: "omit",
        redirect: "error", // a redirect could lead somewhere less local than what was approved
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
      const body = r.response.body;
      const release = r.done;
      async function* messages(): AsyncGenerator<SseMessage> {
        const reader = body.getReader();
        const decoder = new TextDecoder();
        const parser = new SseParser();
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            yield* parser.push(decoder.decode(value, { stream: true }));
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
      return { ok: true, messages: messages() };
    },
  };
}

export type { CancelSignal };

/* The browser's own fetch, wired here so that no other module ever names it. */
export function createBrowserEgress(deps: Omit<EgressDeps, "fetch">): Egress {
  return createEgress({ ...deps, fetch: (input, init) => globalThis.fetch(input, init) });
}
