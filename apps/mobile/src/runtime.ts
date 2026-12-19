/* Wires the shared packages together for the iPhone: database, network gateway, providers,
   personality, memory, the knowledge library and the conversation service, plus export and import
   of the whole database. The same pattern as apps/web/src/runtime.ts. Tests build one over an
   in-memory database, a scripted transport and scripted files. */

import {
  APP_VERSION, type AuditEvent, buildBundle, type BundleData, type CancelSignal, type Clock, ConversationService, convertLegacyExport,
  DEFAULT_PERSONA, type Egress, type EmbeddingAccess, type FortressStore, type Hasher, type IdGenerator, type ImportCounts, isLegacyExport,
  isoFromMs, KnowledgeService, LegacyImportError, type LegacyNote, MemoryService, type MergeStrategy, parseBundle, type ParseResult,
  PersonalityService, type ProviderConfig, type ProviderStatus, type ResponseSchema, type Settings, withDefaults,
  builtinTools, localDate, ProgressionService, progressionTools, type McpServer, type ToolDefinition, type ToolSource,
  systemStatus, type SystemStatus, checkPolicy,
} from "@fortress/core";
import { createExtractor, createWebResearcher, decodeUtf8, type OcrReader, type PdfReader } from "@fortress/ingest";
import { McpConnections, type McpServerInfo, mcpTools, refreshServer } from "@fortress/mcp";
import { buildProvider, embeddingAccess, type FoundationModelsBridge, type MlxBridge, type MlxCatalogModel } from "@fortress/providers";
import { MlxModels, type ModelFs } from "./mlx-models.ts";
import { type ImageCatalogModel, ImageModels } from "./image-models.ts";
import { type GalleryFs, type ImageBridge, ImageStudio, type PhotoPicker } from "./images.ts";
import { unzipBundle, zipBundle } from "@fortress/storage";
import type { BuildInfo } from "./build-info.ts";
import type { DeviceFiles } from "./device-files.ts";
import { type AssetsResult, isOnDevice, type OnDeviceEmbeddings } from "./embeddings.ts";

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
  /* Apple’s on-device model through the native module; null when this build or device has none. */
  foundationModels?: FoundationModelsBridge | null;
  /* MLX models (M6b): the native module and where model files are kept; null when this build has none. */
  mlx?: { bridge: MlxBridge; fs: ModelFs; catalog?: readonly MlxCatalogModel[] } | null;
  /* On-device images (D23): the native engine, the model files' folder and the pictures' folder. */
  images?: { bridge: ImageBridge; fs: ModelFs; gallery: GalleryFs; catalog?: readonly ImageCatalogModel[]; randomSeed?: () => number; photos?: PhotoPicker } | null;
  /* SHA-256 of imported files (the library's duplicate check). */
  hash: Hasher;
  /* PDF text and text recognition (the documents module); without them, PDFs and images are kept
     and marked for indexing later. */
  pdf?: PdfReader;
  ocr?: OcrReader;
  /* The file picker and share sheet. */
  files?: DeviceFiles | null;
  /* Sentence embeddings built into iOS, for semantic search without a server. */
  embeddings?: OnDeviceEmbeddings | null;
}

const countsOf = (data: BundleData) => Object.fromEntries(Object.entries(data).map(([k, v]) => [k, Array.isArray(v) ? v.length : Object.keys(v).length]));

export class Runtime {
  readonly conversations: ConversationService;
  readonly personalities: PersonalityService;
  readonly memories: MemoryService;
  /* Progression (D10): tracks, skills, quests and the System's tools. */
  readonly progression: ProgressionService;
  readonly knowledge: KnowledgeService;
  /* Where the orchestrator's tools come from (contracts/tools-spec.md). */
  readonly tools: ToolSource[];
  /* Connections to tool servers (MCP), one per server. */
  readonly mcp: McpConnections;
  readonly egress: Egress;
  readonly files: DeviceFiles | null;
  readonly embeddings: OnDeviceEmbeddings | null;
  readonly build: (() => Promise<BuildInfo>) | null;
  readonly foundationModels: FoundationModelsBridge | null;
  /* MLX models: the bridge, and the downloaded models (Settings → On-device models). */
  readonly mlx: MlxBridge | null;
  readonly mlxModels: MlxModels | null;
  private readonly mlxDeps: { bridge: MlxBridge; installed: MlxModels } | null;
  readonly imageModels: ImageModels | null;
  readonly images: ImageStudio | null;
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
    this.foundationModels = opts.foundationModels ?? null;
    const pause = opts.pause;
    const foundationModels = this.foundationModels;
    this.mlx = opts.mlx?.bridge ?? null;
    this.mlxModels = opts.mlx ? new MlxModels({ egress: this.egress, fs: opts.mlx.fs, audit: (d) => this.audit("data", d), ...(opts.mlx.catalog ? { catalog: opts.mlx.catalog } : {}) }) : null;
    this.mlxDeps = this.mlx && this.mlxModels ? { bridge: this.mlx, installed: this.mlxModels } : null;
    const mlx = this.mlxDeps;
    this.imageModels = opts.images ? new ImageModels({ egress: this.egress, fs: opts.images.fs, audit: (d) => this.audit("data", d), ...(opts.images.catalog ? { catalog: opts.images.catalog } : {}) }) : null;
    this.images = opts.images && this.imageModels
      ? new ImageStudio({
        bridge: opts.images.bridge, models: this.imageModels, fs: opts.images.gallery, ids, clock, audit: (d) => this.audit("data", d),
        ...(opts.images.randomSeed ? { randomSeed: opts.images.randomSeed } : {}),
        photos: opts.images.photos ?? null,
      })
      : null;
    this.personalities = new PersonalityService(store, clock, ids);
    this.memories = new MemoryService(store, clock, ids);
    this.files = opts.files ?? null;
    this.embeddings = opts.embeddings ?? null;
    this.knowledge = new KnowledgeService({
      repo: store, clock, ids, hash: opts.hash,
      extract: createExtractor({ ...(opts.pdf ? { pdf: opts.pdf } : {}), ...(opts.ocr ? { ocr: opts.ocr } : {}) }),
      embeddings: () => this.embeddingAccess(),
      audit: (kind, detail) => void this.audit("data", { action: kind, ...detail }),
    });
    this.mcp = new McpConnections(this.egress, { name: "The Fortress", version: APP_VERSION });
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
          const provider = buildProvider(config, { egress: this.egress, foundationModels, mlx, ...(pause ? { pause } : {}) });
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
    this.listeners.forEach((fn) => fn());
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
      const provider = buildProvider(config, { egress: this.egress, foundationModels: this.foundationModels, mlx: this.mlxDeps });
      if (!provider) return { config, locality: "unknown", supported: false, status: { availability: "unavailable" as const, reason: "unsupported-kind", models: [] } };
      const status: ProviderStatus = config.enabled
        ? await provider.discover()
        : { availability: "unavailable", reason: "disabled", message: "Switched off.", models: [] };
      return { config, locality: provider.locality, supported: true, status };
    }));
  }

  /* One structured-output request (provider-spec §5) to a configured, switched-on provider: the
     reply is a value matching `schema`, already checked against it by the provider. */
  async structured(
    providerId: string, prompt: string, schema: ResponseSchema, signal: CancelSignal = new AbortController().signal,
  ): Promise<{ ok: true; value: unknown } | { ok: false; message: string }> {
    const config = await this.store.getProviderConfig(providerId);
    if (!config?.enabled) return { ok: false, message: "That provider is switched off or has been removed." };
    const provider = buildProvider(config, { egress: this.egress, foundationModels: this.foundationModels, mlx: this.mlxDeps });
    if (!provider) return { ok: false, message: "This provider cannot run on this device." };
    const status = await provider.discover();
    const model = status.models[0];
    if (status.availability !== "available" || !model) return { ok: false, message: status.message ?? "The provider is not available." };
    if (model.capabilities.structuredOutput === "none") return { ok: false, message: `${config.display_name} does not do structured output.` };
    let result: { ok: true; value: unknown } | null = null;
    for await (const ev of provider.generate({ model: model.id, messages: [{ role: "user", content: prompt }], responseSchema: schema }, signal)) {
      if (ev.type === "structured") result = { ok: true, value: ev.value };
      else if (ev.type === "error") return { ok: false, message: ev.error.message };
      else if (ev.type === "done") {
        if (ev.finishReason === "cancelled") return { ok: false, message: "Stopped." };
        break;
      }
    }
    return result ?? { ok: false, message: "The provider finished without a structured reply." };
  }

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

  /* What the library's semantic index uses, if it can be used: the embedding built into iOS
     ("on-device:<language>"), or a server on this device or the local network. */
  async embeddingAccess(): Promise<EmbeddingAccess> {
    const id = (await this.settings()).embedding_provider_id as string | null;
    if (!id) return { available: false, reason: "No embedding model is configured." };
    if (isOnDevice(id)) {
      if (!this.embeddings) return { available: false, reason: "On-device embeddings are not in this build of the app." };
      return this.embeddings.access(id);
    }
    return embeddingAccess(await this.store.getProviderConfig(id), this.egress);
  }

  /* Apple's contextual embedding (D20): iOS fetches its files from Apple when they are missing, so
     this runs only with the Internet switch on, after the Library asked the owner. iOS makes the
     download itself, so the audit log records the request and its outcome, not addresses. */
  async requestEmbeddingAssets(code: string): Promise<AssetsResult> {
    if (!this.embeddings) return { ok: false, message: "On-device embeddings are not in this build of the app." };
    if (!checkPolicy("internet", await this.settings()).allowed) {
      await this.audit("data", { action: "embedding-download", language: code, outcome: "blocked" });
      return { ok: false, message: "Internet access is switched off in Settings → Network. Switch it on to download Apple's embedding, then switch it off again if you like." };
    }
    await this.audit("data", { action: "embedding-download", language: code, outcome: "requested" });
    const r = await this.embeddings.requestAssets(code).catch((e: unknown): AssetsResult => ({ ok: false, message: e instanceof Error ? e.message : String(e) }));
    await this.audit("data", { action: "embedding-download", language: code, outcome: r.ok ? (r.available ? "downloaded" : "not-available") : "failed", ...(r.ok ? {} : { error: r.message }) });
    return r;
  }

  /* ------------------------------------------------ export and import (same as the web app) */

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
    return parseBundle(unzipBundle(bytes), await this.store.knownIds());
  }

  /* A Fortress v0.1/v0.2 JSON export, converted and validated like a bundle; null when the bytes
     are not such an export, so the caller can try them as a bundle. */
  async readLegacyExport(bytes: Uint8Array): Promise<{ parsed: ParseResult; notes: LegacyNote[]; report: string[]; appVersion: string } | null> {
    if (bytes[0] !== 0x7b && !(bytes[0] === 0xef && bytes[3] === 0x7b)) return null; // "{" (optionally after a BOM)
    let value: unknown;
    try {
      // strict UTF-8 without TextDecoder: the iPhone's fallback decoder cannot refuse bad bytes
      const text = decodeUtf8(bytes);
      if (text === null) throw new Error("not UTF-8");
      value = JSON.parse(text);
    } catch {
      throw new LegacyImportError("This file is not valid JSON, so it cannot be an export from the old Fortress app.");
    }
    if (!isLegacyExport(value)) {
      // A personality file picked here by mistake: say where it goes instead.
      const p = value as { format?: unknown; kind?: unknown; document?: { name?: unknown } } | null;
      if (p && p.format === "fortress-personality-export") {
        const name = typeof p.document?.name === "string" && p.document.name.trim() ? p.document.name.trim() : "a personality";
        throw new LegacyImportError(p.kind === "core"
          ? `This is a personality file (${name}), not a data export. To use it, open Personality, open ${name} and tap Load a new version from file…, or tap Import a personality… to add it separately.`
          : `This is a personality file (${name}), not a data export. To add it, open Personality and tap Import a personality….`);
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
    await this.images?.clear(); // pictures are the person's data too (images-spec §3)
    await this.audit("data", { action: "wipe" });
    await this.init();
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
}
