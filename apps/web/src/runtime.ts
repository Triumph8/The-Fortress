/* Wires the packages together for the browser: database, network gateway,
   providers and the conversation service. Tests build one with an in-memory
   database and a scripted fetch. */

import {
  APP_VERSION, type AuditEvent, buildBundle, type BundleData, type Clock, ConversationService, createUuidV7,
  DEFAULT_PERSONA, type Egress, type FortressStore, type IdGenerator, isoFromMs, type MergeStrategy, parseBundle,
  type ParseResult, type ProviderConfig, type ProviderStatus, withDefaults,
} from "@fortress/core";
import { createBrowserEgress } from "@fortress/egress-web";
import { buildProvider } from "@fortress/providers-web";
import { migrate, openWorkerDriver, type SqlDriver, SqliteStore, unzipBundle, zipBundle } from "@fortress/storage-web";

export interface ProviderView {
  config: ProviderConfig;
  locality: string;
  status: ProviderStatus;
  supported: boolean;
}

export class Runtime {
  readonly conversations: ConversationService;
  readonly egress: Egress;
  private readonly auditListeners = new Set<() => void>();

  constructor(
    readonly store: FortressStore,
    readonly clock: Clock,
    readonly ids: IdGenerator,
    readonly storage: { persistent: boolean; note?: string },
    opts: { egress?: (audit: (detail: Record<string, unknown>) => Promise<void>) => Egress; pause?: () => Promise<void> } = {},
  ) {
    const auditEgress = (d: Record<string, unknown>) => this.audit("egress", d);
    this.egress = opts.egress?.(auditEgress) ?? createBrowserEgress({ settings: () => store.getSettings(), audit: auditEgress });
    const pause = opts.pause;
    this.conversations = new ConversationService({
      store, clock, ids, persona: DEFAULT_PERSONA,
      providers: async () =>
        (await store.listProviderConfigs()).flatMap((config) => {
          const provider = buildProvider(config, { egress: this.egress, ...(pause ? { pause } : {}) });
          return provider ? [{ config, provider }] : [];
        }),
    });
  }

  now() {
    return isoFromMs(this.clock.nowMs());
  }

  async audit(kind: AuditEvent["kind"], detail: Record<string, unknown>) {
    await this.store.appendAudit({ id: this.ids.next(), at: this.now(), kind, detail });
    this.auditListeners.forEach((fn) => fn());
  }

  /* Called after every audit event; returns an unsubscribe function. */
  onAudit(fn: () => void) {
    this.auditListeners.add(fn);
    return () => void this.auditListeners.delete(fn);
  }

  async settings() {
    return withDefaults(await this.store.getSettings());
  }

  /* Status of every configured provider. Disabled ones are not contacted. */
  async providers(): Promise<ProviderView[]> {
    const configs = await this.store.listProviderConfigs();
    return Promise.all(configs.map(async (config) => {
      const provider = buildProvider(config, { egress: this.egress });
      if (!provider) return { config, locality: "unknown", supported: false, status: { availability: "unavailable" as const, reason: "unsupported-kind", models: [] } };
      const status: ProviderStatus = config.enabled
        ? await provider.discover()
        : { availability: "unavailable", reason: "disabled", message: "Switched off.", models: [] };
      return { config, locality: provider.locality, supported: true, status };
    }));
  }

  async saveProvider(p: Omit<ProviderConfig, "created_at" | "updated_at" | "id"> & { id?: string }) {
    const existing = p.id ? await this.store.getProviderConfig(p.id) : null;
    const now = this.now();
    const config: ProviderConfig = { ...p, id: p.id ?? this.ids.next(), created_at: existing?.created_at ?? now, updated_at: now };
    await this.store.upsertProviderConfig(config);
    return config;
  }

  async exportBundle(): Promise<Uint8Array> {
    const data = await this.store.exportData();
    await this.audit("data", { action: "export", counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])) });
    return zipBundle(buildBundle(data, APP_VERSION, this.now()));
  }

  async readBundle(bytes: Uint8Array): Promise<ParseResult> {
    const files = unzipBundle(bytes);
    return parseBundle(files, { conversationIds: await this.store.conversationIds(), messageIds: await this.store.messageIds() });
  }

  async importBundle(data: BundleData, strategy: MergeStrategy) {
    const counts = await this.store.importData(data, strategy);
    await this.audit("data", { action: "import", strategy, counts });
    return counts;
  }

  async wipe() {
    await this.store.wipe();
    await this.audit("data", { action: "wipe" });
  }
}

/* Why saved storage could not be opened, in words the user can act on. */
export function storageNote(reason: string | undefined): string {
  if (reason && /another open Access Handle|NoModificationAllowed|locked/i.test(reason)) {
    return "The Fortress is already open in another tab, which holds your saved data. This tab is a temporary copy: anything you do here is lost when it closes. Close it and use the other tab.";
  }
  return `Saved storage is unavailable in this browser (${reason ?? "unknown reason"}). Data will be lost when the page closes; export it to keep it.`;
}

const browserClock: Clock = { nowMs: () => Date.now() };
const browserIds = () => createUuidV7(() => Date.now(), (n) => crypto.getRandomValues(new Uint8Array(n)));

async function ready(driver: SqlDriver, clock: Clock) {
  await migrate(driver, isoFromMs(clock.nowMs()));
  return new SqliteStore(driver);
}

/* Production boot: persistent database in a worker, or an in-memory fallback that says so. */
export async function bootBrowser(): Promise<Runtime> {
  const pause = () => new Promise<void>((r) => setTimeout(r, 35));
  try {
    const opened = await openWorkerDriver();
    const store = await ready(opened.driver, browserClock);
    const note = opened.persistent ? undefined : storageNote(opened.reason);
    return new Runtime(store, browserClock, browserIds(), { persistent: opened.persistent, ...(note ? { note } : {}) }, { pause });
  } catch (e) {
    // Loaded only when needed: it runs SQLite on the main thread.
    const { openMemoryDriver } = await import("@fortress/storage-web/memory");
    const store = await ready(await openMemoryDriver(), browserClock);
    const why = e instanceof Error ? e.message : String(e);
    return new Runtime(store, browserClock, browserIds(), { persistent: false, note: `The database worker could not start (${why}). Data is kept in memory only.` }, { pause });
  }
}
