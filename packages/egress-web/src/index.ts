/* The browser's network wiring: the one place in the web app that names fetch (enforced by
   scripts/check-architecture.mjs). All policy, audit and streaming logic is in @fortress/egress. */

import type { Egress } from "@fortress/core";
import { createEgress, type EgressDeps } from "@fortress/egress";

export function createBrowserEgress(deps: Omit<EgressDeps, "transport">): Egress {
  return createEgress({ ...deps, transport: (url, init) => globalThis.fetch(url, init) });
}
