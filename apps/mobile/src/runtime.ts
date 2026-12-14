/* Wires the shared packages together for the iPhone: database, network gateway, providers,
   personality, memory and the conversation service. The same pattern as apps/web/src/runtime.ts;
   the library (knowledge), import and export arrive with the M4 screens. Tests build one over an
   in-memory database and a scripted transport. */

import {
  type AuditEvent, type Clock, ConversationService, DEFAULT_PERSONA, type Egress, type FortressStore, type IdGenerator, isoFromMs,
  MemoryService, PersonalityService, type ProviderConfig, type ProviderStatus, type Settings, withDefaults,
} from "@fortress/core";
import { buildProvider } from "@fortress/providers";
import type { BuildInfo } from "./build-info.ts";

export interface ProviderView {
  config: ProviderConfig;
  locality: string;
  status: ProviderStatus;
  supported: boolean;
}

export interface RuntimeOptions {
  /* Builds the network gateway, given the audit writer. */
  egress: (audit: (detail: Record<string, unknown>) => Promise<void>) => Egress;
  /* Delay between test-provider words, so a reply visibly streams and can be stopped. */
  pause?: () => Promise<void>;
  /* Engine, text decoding, SQLite and FTS5, for Settings → This build. */
  build?: () => Promise<BuildInfo>;
}

export class Runtime {
  readonly conversations: ConversationService;
  readonly personalities: PersonalityService;
  readonly memories: MemoryService;
  readonly egress: Egress;
  readonly build: (() => Promise<BuildInfo>) | null;
  private readonly listeners = new Set<() => void>();

  constructor(
    readonly store: FortressStore,
    readonly clock: Clock,
    readonly ids: IdGenerator,
    readonly storage: { persistent: boolean; note?: string },
    opts: RuntimeOptions,
  ) {
    this.egress = opts.egress((d) => this.audit("egress", d));
    this.build = opts.build ?? null;
    const pause = opts.pause;
    this.personalities = new PersonalityService(store, clock, ids);
    this.memories = new MemoryService(store, clock, ids);
    this.conversations = new ConversationService({
      store, clock, ids, persona: DEFAULT_PERSONA, personalities: this.personalities,
      providers: async () =>
        (await store.listProviderConfigs()).flatMap((config) => {
          const provider = buildProvider(config, { egress: this.egress, ...(pause ? { pause } : {}) });
          return provider ? [{ config, provider }] : [];
        }),
    });
  }

  /* First-run data: the default personality. */
  async init() {
    await this.personalities.ensureDefault();
    return this;
  }

  now() {
    return isoFromMs(this.clock.nowMs());
  }

  async audit(kind: AuditEvent["kind"], detail: Record<string, unknown>) {
    await this.store.appendAudit({ id: this.ids.next(), at: this.now(), kind, detail });
    this.listeners.forEach((fn) => fn());
  }

  /* Called after every audit event; returns an unsubscribe function. */
  onAudit(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  async settings(): Promise<Settings> {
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
}
