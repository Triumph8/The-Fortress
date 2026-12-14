/* System status for the Dashboard (decision D9): providers, network switches, storage, the
   library's indexes, the last backup and tool servers, plus what needs the person's attention.
   Gathered from the store and the runtime; reads only. Checking providers goes through each
   provider's own discovery, which the network gateway allows or refuses like any other request. */

import type { KnowledgeService } from "./knowledge.ts";
import { NETWORK_SETTINGS } from "./policy.ts";
import type { ProviderStatus } from "./provider.ts";
import { withDefaults } from "./settings.ts";
import type { FortressStore, StoreStats } from "./store.ts";
import type { Clock, ProviderConfig } from "./types.ts";

export interface ProviderSummary {
  config: ProviderConfig;
  locality: string;
  supported: boolean;
  status: ProviderStatus;
}

export interface StatusInputs {
  store: FortressStore;
  knowledge: Pick<KnowledgeService, "semanticStatus">;
  providers: () => Promise<ProviderSummary[]>;
  storage: { persistent: boolean; note?: string };
  clock: Clock;
}

export type Attention = { level: "warn" | "info"; area: "providers" | "storage" | "library" | "backup" | "network"; text: string };

export interface SystemStatus {
  at: string;
  providers: ProviderSummary[];
  network: { localNetwork: boolean; internet: boolean };
  storage: { persistent: boolean; note?: string };
  stats: StoreStats;
  semantic: { available: true; key: string; indexed: number } | { available: false; reason: string };
  backup: { lastExportAt: string | null; daysSince: number | null };
  toolServers: { name: string; enabled: boolean; tools: number }[];
  attention: Attention[];
}

/* A full export older than this is called out. */
export const BACKUP_REMINDER_DAYS = 30;
const DAY_MS = 86_400_000;

export async function systemStatus(i: StatusInputs): Promise<SystemStatus> {
  const nowMs = i.clock.nowMs();
  const [settings, stats, providers, semantic, servers] = await Promise.all([
    i.store.getSettings().then(withDefaults),
    i.store.stats(),
    i.providers(),
    i.knowledge.semanticStatus(),
    i.store.listMcpServers(),
  ]);
  const network = { localNetwork: settings[NETWORK_SETTINGS.localNetwork] === true, internet: settings[NETWORK_SETTINGS.internet] === true };
  const lastExportAt = stats.lastExport?.at ?? null;
  const daysSince = lastExportAt ? Math.max(0, Math.floor((nowMs - Date.parse(lastExportAt)) / DAY_MS)) : null;
  const status: Omit<SystemStatus, "attention"> = {
    at: new Date(nowMs).toISOString(),
    providers,
    network,
    storage: i.storage,
    stats,
    semantic,
    backup: { lastExportAt, daysSince },
    toolServers: servers.map((s) => ({ name: s.name, enabled: s.enabled, tools: s.tools.length })),
  };
  return { ...status, attention: attentionFor(status) };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/* Plain-language points, most important first. Exported for tests. */
export function attentionFor(s: Omit<SystemStatus, "attention">): Attention[] {
  const out: Attention[] = [];
  if (!s.storage.persistent) out.push({ level: "warn", area: "storage", text: "Data is kept in memory only and will be lost when the app closes." });
  const enabled = s.providers.filter((p) => p.config.enabled);
  if (enabled.length === 0) out.push({ level: "warn", area: "providers", text: "No model provider is switched on, so the Fortress cannot answer." });
  else if (!enabled.some((p) => p.status.availability === "available")) out.push({ level: "warn", area: "providers", text: "No switched-on model provider is available right now." });
  const d = s.stats.documents;
  if (d.failed) out.push({ level: "warn", area: "library", text: `${plural(d.failed, "document")} could not be read.` });
  if (d.needs_ocr) out.push({ level: "info", area: "library", text: `${plural(d.needs_ocr, "document")} ${d.needs_ocr === 1 ? "needs" : "need"} text recognition (OCR) before they can be searched.` });
  if (d.partial) out.push({ level: "info", area: "library", text: `${plural(d.partial, "document")} ${d.partial === 1 ? "was" : "were"} only partly read.` });
  if (s.stats.keywordIndexed !== s.stats.chunks) {
    out.push({ level: "warn", area: "library", text: `The keyword index has ${s.stats.keywordIndexed} of ${s.stats.chunks} passages; re-index the affected documents.` });
  }
  if (s.semantic.available && s.stats.chunks > s.semantic.indexed) {
    out.push({ level: "info", area: "library", text: `${plural(s.stats.chunks - s.semantic.indexed, "passage")} ${s.stats.chunks - s.semantic.indexed === 1 ? "has" : "have"} no semantic vector yet; keyword search still finds them.` });
  }
  const hasData = s.stats.conversations + s.stats.documents.total + s.stats.memories.confirmed + s.stats.memories.pending > 0;
  if (hasData && s.backup.daysSince === null) out.push({ level: "info", area: "backup", text: "Nothing has been exported yet. An export is your own copy of everything." });
  else if (hasData && s.backup.daysSince !== null && s.backup.daysSince >= BACKUP_REMINDER_DAYS) {
    out.push({ level: "info", area: "backup", text: `The last full export was ${s.backup.daysSince} days ago.` });
  }
  if (s.network.internet) out.push({ level: "info", area: "network", text: "Internet access is switched on." });
  return out;
}

/* One line for a provider's state, the same on both apps' Dashboards. */
export function providerStatusText(p: ProviderSummary): { text: string; tone: "ok" | "warn" | "off" } {
  const s = p.status;
  if (!p.supported) return { text: "Not supported in this app", tone: "warn" };
  if (!p.config.enabled) return { text: "Off", tone: "off" };
  if (s.availability === "available") return { text: `Available · ${s.models.length} model${s.models.length === 1 ? "" : "s"}`, tone: "ok" };
  if (s.reason === "policy-blocked") return { text: "Blocked by your network settings", tone: "warn" };
  return { text: s.message ?? s.reason ?? s.availability, tone: "warn" };
}
