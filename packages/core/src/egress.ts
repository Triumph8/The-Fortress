/* The single gateway for network traffic. Implemented once, in packages/egress, and given each
   platform's transport by egress-web (browser) or egress-native (iPhone, M2c). Nothing else in the
   app may reach the network. */

import type { CancelSignal, Locality } from "./provider.ts";

export interface EgressRequest {
  url: string;
  method: "GET" | "POST";
  body?: unknown; // JSON-encoded by the gateway
  purpose: string; // shown in the audit log, e.g. "provider:discover"
  timeoutMs?: number;
  signal?: CancelSignal;
  /* Extra request headers; only those in EXTRA_HEADERS are sent (no credentials or cookies). */
  headers?: Record<string, string>;
}

/* The only extra request headers the gateway sends: the MCP transport's own (tools-spec §8). */
export const EXTRA_HEADERS = ["mcp-session-id", "mcp-protocol-version", "last-event-id"] as const;

/* The answer to `exchange`: JSON, a stream, or nothing (202 Accepted), plus response headers. */
export type EgressExchange =
  | { ok: true; status: number; header(name: string): string | null; kind: "json"; data: unknown }
  | { ok: true; status: number; header(name: string): string | null; kind: "stream"; messages: AsyncIterable<SseMessage> }
  | { ok: true; status: number; header(name: string): string | null; kind: "empty" };

export type EgressFailure = {
  ok: false;
  code: "policy-blocked" | "network" | "http" | "timeout" | "cancelled" | "bad-response";
  status?: number;
  message: string;
  locality: Locality;
};

export interface SseMessage {
  event: string;
  data: string;
}

export interface Egress {
  json(req: EgressRequest): Promise<{ ok: true; data: unknown } | EgressFailure>;
  /* Server-sent events. Fails before the first message if blocked or unreachable. */
  sse(req: EgressRequest): Promise<{ ok: true; messages: AsyncIterable<SseMessage> } | EgressFailure>;
  /* A request whose answer may be JSON or a stream, whichever the server chooses (MCP). */
  exchange(req: EgressRequest): Promise<EgressExchange | EgressFailure>;
  /* A file, streamed to `sink` chunk by chunk (model downloads, M6b). `timeoutMs` is how long the
     server may stay silent, not the whole download. For internet requests the gateway follows up
     to 5 redirects itself, each audited, and only to HTTPS hosts on the internet. */
  download(req: EgressRequest, sink: DownloadSink): Promise<{ ok: true; bytes: number } | EgressFailure>;
}

export interface DownloadSink {
  write(chunk: Uint8Array): Promise<void>;
  progress?(bytes: number): void;
}
