/* Network policy and provider selection (contracts/policy-spec.md). */

import type { Availability, Locality } from "./provider.ts";
import type { Settings } from "./types.ts";

export const LOCALITY_RANK: Record<Locality, number> = { "on-device": 0, "local-network": 1, internet: 2 };

export const NETWORK_SETTINGS = {
  localNetwork: "network.local_network.enabled",
  internet: "network.internet.enabled",
} as const;

/* Kinds that run inside the app; always on-device whatever their endpoint. */
export const IN_PROCESS_KINDS = new Set(["mock", "apple-foundation", "mlx", "llama-cpp"]);

function parseIPv4(host: string): number[] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const out: number[] = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n > 255) return null;
    out.push(n);
  }
  return out;
}

/* Minimal URL split that behaves the same in every language: scheme://[userinfo@]host[:port][/…] */
function hostOf(url: string): { scheme: string; host: string } | null {
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]*)/.exec(url.trim());
  if (!m) return null;
  let authority = m[2] ?? "";
  const at = authority.lastIndexOf("@");
  if (at >= 0) authority = authority.slice(at + 1);
  let host: string;
  if (authority.startsWith("[")) {
    const end = authority.indexOf("]");
    if (end < 0) return null;
    host = authority.slice(1, end);
  } else {
    host = authority.replace(/:\d*$/, "");
  }
  if (!host) return null;
  return { scheme: (m[1] ?? "").toLowerCase(), host: host.toLowerCase() };
}

export function classifyEndpoint(url: string): Locality {
  const parsed = hostOf(url);
  if (!parsed || (parsed.scheme !== "http" && parsed.scheme !== "https")) return "internet";
  const { host } = parsed;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return "local-network";
  const v4 = parseIPv4(host);
  if (v4) {
    const [a, b] = v4 as [number, number, number, number];
    if (a === 127 || a === 10) return "local-network";
    if (a === 172 && b >= 16 && b <= 31) return "local-network";
    if (a === 192 && b === 168) return "local-network";
    if (a === 169 && b === 254) return "local-network";
    return "internet";
  }
  if (host.includes(":")) {
    if (host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:")) return "local-network";
  }
  return "internet";
}

export function providerLocality(kind: string, endpoint: string): Locality {
  return IN_PROCESS_KINDS.has(kind) ? "on-device" : classifyEndpoint(endpoint);
}

export type PolicyDecision = { allowed: true } | { allowed: false; reason: "local-network-disabled" | "internet-disabled" };

export function checkPolicy(locality: Locality, settings: Settings): PolicyDecision {
  if (locality === "on-device") return { allowed: true };
  if (locality === "local-network") {
    return settings[NETWORK_SETTINGS.localNetwork] === true ? { allowed: true } : { allowed: false, reason: "local-network-disabled" };
  }
  return settings[NETWORK_SETTINGS.internet] === true ? { allowed: true } : { allowed: false, reason: "internet-disabled" };
}

export interface SelectionCandidate {
  id: string;
  locality: Locality;
  enabled: boolean;
  availability: Availability;
  modelCount: number;
}

export type SelectionResult =
  | { provider: string; fallback: boolean }
  | { provider: null; reason: "not-configured" | "policy-blocked" | "unavailable" };

const byRankThenId = (a: SelectionCandidate, b: SelectionCandidate) =>
  LOCALITY_RANK[a.locality] - LOCALITY_RANK[b.locality] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function selectProvider(
  providers: SelectionCandidate[],
  settings: Settings,
  opts: { defaultProviderId?: string | null; preferredProviderId?: string | null } = {},
): SelectionResult {
  const enabled = providers.filter((p) => p.enabled);
  if (!enabled.length) return { provider: null, reason: "not-configured" };
  const find = (id?: string | null) => (id ? enabled.find((p) => p.id === id) : undefined);
  const intended = find(opts.preferredProviderId) ?? find(opts.defaultProviderId) ?? [...enabled].sort(byRankThenId)[0]!;
  const originRank = LOCALITY_RANK[intended.locality];
  const others = enabled.filter((p) => p.id !== intended.id && LOCALITY_RANK[p.locality] <= originRank).sort(byRankThenId);
  for (const c of [intended, ...others]) {
    if (checkPolicy(c.locality, settings).allowed && c.availability === "available" && c.modelCount > 0) {
      return { provider: c.id, fallback: c.id !== intended.id };
    }
  }
  return { provider: null, reason: checkPolicy(intended.locality, settings).allowed ? "unavailable" : "policy-blocked" };
}
