/* The iPhone's network wiring: the one place in the iPhone app that names fetch (enforced by
   scripts/check-architecture.mjs). All policy, audit and streaming logic is in @fortress/egress.

   It uses Expo's fetch (expo/fetch), not React Native's global fetch: Expo's streams the response
   body (needed for replies that arrive word by word), honours redirect: "error" (a redirect could
   lead somewhere less local than what was approved) and sends no cookies with credentials: "omit".
   React Native's global fetch does none of these. expo is a peer dependency: apps/mobile provides it. */

import type { Egress } from "@fortress/core";
import { createEgress, type EgressDeps, type TransportResponse } from "@fortress/egress";
import { fetch } from "expo/fetch";
import { ensureTextDecoder } from "./utf8.ts";

export { Utf8Decoder } from "./utf8.ts";

let decoding: "engine" | "app" | null = null;

/* Which UTF-8 decoder streamed replies use: the JavaScript engine's own, or the app's
   (Utf8Decoder). Known once createNativeEgress has run; shown in Settings → This build. */
export function textDecoding(): "engine" | "app" | null {
  return decoding;
}

export function createNativeEgress(deps: Omit<EgressDeps, "transport">): Egress {
  decoding = ensureTextDecoder();
  return createEgress({
    ...deps,
    transport: async (url, init) => (await fetch(url, init)) as unknown as TransportResponse,
  });
}
