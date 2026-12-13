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
}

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
}
