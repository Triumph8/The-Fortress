/* Wires the packages together for the browser: database, network gateway,
   providers, personality, knowledge library and the conversation service. Tests build
   one with an in-memory database and a scripted fetch. */

import {
  APP_VERSION, type AuditEvent, buildBundle, type BundleData, type Clock, ConversationService, convertLegacyExport, createUuidV7,
  type ImportCounts, isLegacyExport, LegacyImportError, type LegacyNote,
  DEFAULT_PERSONA, type Egress, type EmbeddingAccess, type FortressStore, type Hasher, type IdGenerator, isoFromMs,
  KnowledgeService, MemoryService, type MergeStrategy, parseBundle, type ParseResult, PersonalityService, type ProviderConfig,
  type ProviderStatus, withDefaults, builtinTools, localDate, ProgressionService, progressionTools, type McpServer, type ToolDefinition, type ToolSource,
  systemStatus, type SystemStatus,
} from "@fortress/core";
import { createBrowserEgress } from "@fortress/egress-web";
import { McpConnections, type McpServerInfo, mcpTools, refreshServer } from "@fortress/mcp";
import { viaLocalBridge } from "./local-bridge.ts";
import { createExtractor, createWebResearcher, type PdfReader } from "@fortress/ingest";
import { buildProvider, embeddingAccess } from "@fortress/providers";
import { migrate, openWorkerDriver, type SqlDriver, SqliteStore, unzipBundle, zipBundle } from "@fortress/storage-web";

export interface ProviderView {
  config: ProviderConfig;
  locality: string;
  status: ProviderStatus;
  supported: boolean;
}

export interface RuntimeOptions {
  egress?: (audit: (detail: Record<string, unknown>) => Promise<void>) => Egress;
  pause?: () => Promise<void>;
  pdf?: PdfReader;
  hash?: Hasher;
  /* How a tool server's address is reached; by default servers on this computer go through the
     app's own server (local-bridge.ts). Tests that talk to a server directly pass (e) => e. */
  mcpRoute?: (endpoint: string) => string;
}

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
export const webHash: Hasher = async (data) =>
  hex(await crypto.subtle.digest("SHA-256", typeof data === "string" ? new TextEncoder().encode(data) : data.slice()));

/* The PDF reader is loaded only when a PDF is actually imported. */
const lazyPdf: PdfReader = async (bytes) => (await import("./pdf.ts")).readPdf(bytes);

const countsOf = (data: BundleData) => Object.fromEntries(Object.entries(data).map(([k, v]) => [k, Array.isArray(v) ? v.length : Object.keys(v).length]));

export class Runtime {
  readonly conversations: ConversationService;
  readonly personalities: PersonalityService;
  readonly knowledge: KnowledgeService;
  /* Where the orchestrator's tools come from (contracts/tools-spec.md). */
  readonly tools: ToolSource[];
  /* Connections to tool servers (MCP), one per server. */
  readonly mcp: McpConnections;
  readonly memories: MemoryService;
  /* Progression (D10): tracks, skills, quests and the System's tools. */
  readonly progression: ProgressionService;
  readonly egress: Egress;
  private readonly auditListeners = new Set<() => void>();

  constructor(
    readonly store: FortressStore,
    readonly clock: Clock,
    readonly ids: IdGenerator,
    readonly storage: { persistent: boolean; note?: string },
    opts: RuntimeOptions = {},
  ) {
    const auditEgress = (d: Record<string, unknown>) => this.audit("egress", d);
    this.egress = opts.egress?.(auditEgress) ?? createBrowserEgress({ settings: () => store.getSettings(), audit: auditEgress });
    const pause = opts.pause;
    this.personalities = new PersonalityService(store, clock, ids);
    this.memories = new MemoryService(store, clock, ids);
    this.knowledge = new KnowledgeService({
      repo: store, clock, ids, hash: opts.hash ?? webHash,
      extract: createExtractor({ pdf: opts.pdf ?? lazyPdf }),
      embeddings: () => this.embeddingAccess(),
      audit: (kind, detail) => void this.audit("data", { action: kind, ...detail }),
    });
    this.mcp = new McpConnections(this.egress, { name: "The Fortress", version: APP_VERSION }, opts.mcpRoute ?? viaLocalBridge);
    this.progression = new ProgressionService(store, clock, ids, () => localDate(clock.nowMs()));
    this.tools = [
      builtinTools({ store, clock, ids, knowledge: this.knowledge }), progressionTools(this.progression),
      mcpTools({ listServers: () => store.listMcpServers(), connections: this.mcp }),
    ];
    this.conversations = new ConversationService({
      store, clock, ids, persona: DEFAULT_PERSONA, personalities: this.personalities, knowledge: this.knowledge, tools: this.tools, progression: this.progression,
      web: createWebResearcher(this.egress),
      providers: async () =>
        (await store.listProviderConfigs()).flatMap((config) => {
          const provider = buildProvider(config, { egress: this.egress, ...(pause ? { pause } : {}) });
          return provider ? [{ config, provider }] : [];
        }),
    });
  }

  /* First-run data: the default personality and the initial library collections. */
  async init() {
    await this.personalities.ensureDefault();
    await this.knowledge.ensureInitialCollections();
    return this;
  }

  now() {
    return isoFromMs(this.clock.nowMs());
  }

  async audit(kind: AuditEvent["kind"], detail: Record<string, unknown>) {
    await this.store.appendAudit({ id: this.ids.next(), at: this.now(), kind, detail });
    this.auditListeners.forEach((fn) => fn());
  }

  /* Clears the audit log at the user's request, keeping the last export's record, and records that
     it was cleared, so the log never silently loses history. */
  async clearAudit() {
    const removed = await this.store.clearAudit();
    await this.audit("data", { action: "audit-cleared", removed });
    return removed;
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

  /* Everything the Dashboard shows (D9). Checks the switched-on providers, like Settings does. */
  async status(): Promise<SystemStatus> {
    return systemStatus({ store: this.store, knowledge: this.knowledge, providers: () => this.providers(), storage: this.storage, clock: this.clock });
  }

  async saveProvider(p: Omit<ProviderConfig, "created_at" | "updated_at" | "id"> & { id?: string }) {
    const existing = p.id ? await this.store.getProviderConfig(p.id) : null;
    const now = this.now();
    const config: ProviderConfig = { ...p, id: p.id ?? this.ids.next(), created_at: existing?.created_at ?? now, updated_at: now };
    await this.store.upsertProviderConfig(config);
    return config;
  }

  /* The server chosen for the library's semantic index, if it can be used. */
  /* Every tool an agent could be given, for the permissions screen. */
  async toolCatalog(): Promise<ToolDefinition[]> {
    return (await Promise.all(this.tools.map((t) => t.catalog()))).flat();
  }

  /* ---- tool servers (MCP, contracts/tools-spec.md §9). Added servers are on; their tools are
     offered only after "Check tools" has fetched them, and each asks first by default. */
  async addMcpServer(name: string, endpoint: string): Promise<McpServer> {
    const now = this.now();
    const server: McpServer = { id: this.ids.next(), name, endpoint, enabled: true, tool_risks: {}, tools: [], created_at: now, updated_at: now };
    await this.store.upsertMcpServer(server);
    await this.audit("data", { action: "mcp-server-added", server: server.id });
    return server;
  }

  async checkMcpServer(id: string): Promise<{ server: McpServer; info: McpServerInfo }> {
    const server = await this.store.getMcpServer(id);
    if (!server) throw new Error("That tool server no longer exists.");
    return refreshServer(server, { connections: this.mcp, save: (s) => this.store.upsertMcpServer(s), clock: this.clock });
  }

  async updateMcpServer(id: string, change: Partial<Pick<McpServer, "enabled" | "tool_risks">>): Promise<void> {
    const server = await this.store.getMcpServer(id);
    if (!server) return;
    await this.store.upsertMcpServer({ ...server, ...change, updated_at: this.now() });
  }

  /* Also removes the agents' grants for its tools. */
  async removeMcpServer(id: string): Promise<void> {
    await this.store.deleteMcpServer(id);
    this.mcp.forget(id);
    await this.audit("data", { action: "mcp-server-removed", server: id });
  }

  async embeddingAccess(): Promise<EmbeddingAccess> {
    const id = (await this.settings()).embedding_provider_id as string | null;
    if (!id) return { available: false, reason: "No embedding model is configured." };
    return embeddingAccess(await this.store.getProviderConfig(id), this.egress);
  }

  async exportBundle(): Promise<Uint8Array> {
    const data = await this.store.exportData();
    await this.audit("data", { action: "export", counts: countsOf(data) });
    return zipBundle(buildBundle(data, APP_VERSION, this.now()));
  }

  /* One collection with its documents, originals, passages and notes. */
  async exportCollection(collectionId: string): Promise<Uint8Array> {
    const data = await this.store.exportData(collectionId);
    await this.audit("data", { action: "export-collection", collection_id: collectionId, counts: countsOf(data) });
    return zipBundle(buildBundle(data, APP_VERSION, this.now()));
  }

  async readBundle(bytes: Uint8Array): Promise<ParseResult> {
    const files = unzipBundle(bytes);
    return parseBundle(files, await this.store.knownIds());
  }

  /* A Fortress v0.1/v0.2 JSON export, converted and validated like a bundle. Returns null when the
     bytes are not such an export, so the caller can try them as a bundle instead. */
  async readLegacyExport(bytes: Uint8Array): Promise<{ parsed: ParseResult; notes: LegacyNote[]; report: string[]; appVersion: string } | null> {
    if (bytes[0] !== 0x7b && !(bytes[0] === 0xef && bytes[3] === 0x7b)) return null; // "{" (optionally after a BOM)
    let value: unknown;
    try {
      value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch {
      throw new LegacyImportError("This file is not valid JSON, so it cannot be an export from the old Fortress app.");
    }
    if (!isLegacyExport(value)) {
      // A personality file picked here by mistake: say where it goes instead.
      const p = value as { format?: unknown; kind?: unknown; document?: { name?: unknown } } | null;
      if (p && p.format === "fortress-personality-export") {
        const name = typeof p.document?.name === "string" && p.document.name.trim() ? p.document.name.trim() : "a personality";
        throw new LegacyImportError(`This is a personality file (${name}), not a data export. To add it, open Personality and choose Import a personality….`);
      }
      throw new LegacyImportError("This JSON file is not an export from The Fortress v0.1 or v0.2.");
    }
    const now = this.now();
    const conv = convertLegacyExport(value, { now });
    const parsed = parseBundle(buildBundle(conv.data, APP_VERSION, now), await this.store.knownIds());
    return { parsed, notes: conv.notes, report: conv.report, appVersion: conv.appVersion };
  }

  /* Imports the converted rows, then the old knowledge notes through the normal library pipeline. */
  async importLegacy(data: BundleData, notes: LegacyNote[], appVersion: string, strategy: MergeStrategy) {
    const counts: ImportCounts = await this.importBundle(data, strategy);
    const outcomes = [];
    if (notes.length) {
      const name = `Imported from v${appVersion}`;
      const col = (await this.store.findCollectionByName(name)) ?? (await this.knowledge.createCollection(name, "Knowledge notes from the old Fortress app."));
      const enc = new TextEncoder();
      for (const n of notes) outcomes.push(await this.knowledge.importFile(col.id, { name: n.name, bytes: enc.encode(n.text), mediaType: "text/markdown" }, { origin: n.origin }));
    }
    return { counts, notes: outcomes };
  }

  async importBundle(data: BundleData, strategy: MergeStrategy) {
    const counts = await this.store.importData(data, strategy);
    await this.audit("data", { action: "import", strategy, counts });
    await this.init(); // a bundle may not contain a core personality
    return counts;
  }

  async wipe() {
    await this.store.wipe();
    await this.audit("data", { action: "wipe" });
    await this.init();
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
    return new Runtime(store, browserClock, browserIds(), { persistent: opened.persistent, ...(note ? { note } : {}) }, { pause }).init();
  } catch (e) {
    // Loaded only when needed: it runs SQLite on the main thread.
    const { openMemoryDriver } = await import("@fortress/storage-web/memory");
    const store = await ready(await openMemoryDriver(), browserClock);
    const why = e instanceof Error ? e.message : String(e);
    return new Runtime(store, browserClock, browserIds(), { persistent: false, note: `The database worker could not start (${why}). Data is kept in memory only.` }, { pause }).init();
  }
}
