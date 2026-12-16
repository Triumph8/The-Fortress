/* FortressStore on SQLite. Same schema (contracts/sqlite) as the iOS app will use. */

import {
  type AuditEvent, BUNDLE_TABLES, type BundleData, type BundleTable, type Chunk, checkSetting, type Collection, type Conversation,
  type ConversationSettings, DEFAULT_CONVERSATION_SETTINGS, emptyBundleData, type FortressStore, type ImportCounts, type KnownIds,
  type LibraryDocument, type McpServer, type Memory, type MergeStrategy, type Message, type Personality, type PersonalityVersion, type ProviderConfig,
  type ProgressData, type ProgressEntry, type ProgressKind, type ProgressQuest, type ProgressSkill, type ProgressTrack,
  type RetrievalEvent, type SearchFilter, type Settings, type SourceNote, type StoreStats, type ToolGrant,
} from "@fortress/core";
import type { Row, SqlDriver, SqlParam, Statement } from "./driver.ts";

type Cell = SqlParam | undefined;
const bool = (v: Cell) => v === 1;
const json = <T>(v: Cell, fallback: T): T => {
  try {
    return typeof v === "string" ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
};
const str = (v: Cell) => (v === null || v === undefined ? null : String(v));
const num = (v: Cell) => (v === null || v === undefined ? null : Number(v));
const bytes = (v: Cell) => (v instanceof Uint8Array ? v : new Uint8Array());

const toConversation = (r: Row): Conversation => ({
  id: String(r.id), title: String(r.title), archived: bool(r.archived),
  created_at: String(r.created_at), updated_at: String(r.updated_at),
});
const toMessage = (r: Row): Message => ({
  id: String(r.id), conversation_id: String(r.conversation_id), role: r.role as Message["role"],
  content: String(r.content), provider_id: str(r.provider_id), model_id: str(r.model_id),
  status: r.status as Message["status"], created_at: String(r.created_at),
});
const toMemory = (r: Row): Memory => ({
  id: String(r.id), content: String(r.content), category: String(r.category), origin: r.origin as Memory["origin"],
  review_status: r.review_status as Memory["review_status"], status: r.status as Memory["status"],
  confidence: num(r.confidence), source_message_id: str(r.source_message_id),
  source_document_id: str(r.source_document_id), created_at: String(r.created_at), updated_at: String(r.updated_at),
  reviewed_at: str(r.reviewed_at), scope: (r.scope ?? "long_term") as Memory["scope"], conversation_id: str(r.conversation_id),
  agent_id: str(r.agent_id), project: String(r.project ?? ""),
});
const toProvider = (r: Row): ProviderConfig => ({
  id: String(r.id), kind: String(r.kind), display_name: String(r.display_name), endpoint: String(r.endpoint),
  enabled: bool(r.enabled), options: json(r.options, {}), created_at: String(r.created_at), updated_at: String(r.updated_at),
});
const toPersonality = (r: Row): Personality => ({
  id: String(r.id), name: String(r.name), kind: r.kind as Personality["kind"], base_id: str(r.base_id),
  active_version: Number(r.active_version), created_at: String(r.created_at), updated_at: String(r.updated_at),
});
const toVersion = (r: Row): PersonalityVersion => ({
  personality_id: String(r.personality_id), version: Number(r.version), document: json(r.document, null as never),
  note: String(r.note), created_at: String(r.created_at),
});
const toCollection = (r: Row): Collection => ({
  id: String(r.id), name: String(r.name), description: String(r.description), created_at: String(r.created_at), updated_at: String(r.updated_at),
});
const toDocument = (r: Row): LibraryDocument => ({
  id: String(r.id), collection_id: String(r.collection_id), original_filename: String(r.original_filename), title: String(r.title),
  title_source: r.title_source as LibraryDocument["title_source"], author: String(r.author), author_source: r.author_source as LibraryDocument["author_source"],
  origin: String(r.origin), usage_notes: String(r.usage_notes), format: r.format as LibraryDocument["format"], media_type: String(r.media_type),
  size_bytes: Number(r.size_bytes), sha256: String(r.sha256), content_sha256: String(r.content_sha256), status: r.status as LibraryDocument["status"],
  extraction_confidence: num(r.extraction_confidence), page_count: num(r.page_count), problems: json(r.problems, []),
  imported_at: String(r.imported_at), source_updated_at: str(r.source_updated_at), updated_at: String(r.updated_at),
});
const toChunk = (r: Row): Chunk => ({
  id: String(r.id), document_id: String(r.document_id), collection_id: String(r.collection_id), ordinal: Number(r.ordinal),
  text: String(r.text), heading: String(r.heading), page_start: num(r.page_start), page_end: num(r.page_end),
});
const toNote = (r: Row): SourceNote => ({
  id: String(r.id), document_id: String(r.document_id), chunk_id: str(r.chunk_id), kind: r.kind as SourceNote["kind"],
  author: r.author as SourceNote["author"], text: String(r.text), created_at: String(r.created_at),
});
const toRetrieval = (r: Row): RetrievalEvent => ({
  id: String(r.id), at: String(r.at), query: String(r.query), mode: r.mode as RetrievalEvent["mode"], collection_ids: json(r.collection_ids, []),
  conversation_id: str(r.conversation_id), message_id: str(r.message_id), results: json(r.results, []),
});
const toConversationSettings = (r: Row): ConversationSettings => ({
  conversation_id: String(r.conversation_id), agent_id: str(r.agent_id), project: String(r.project),
  knowledge_mode: r.knowledge_mode as ConversationSettings["knowledge_mode"], collection_ids: json(r.collection_ids, []),
  progression: bool(r.progression),
});
const progressBase = (r: Row) => ({
  id: String(r.id), review_status: r.review_status as ProgressTrack["review_status"], origin: r.origin as ProgressTrack["origin"],
  created_at: String(r.created_at), updated_at: String(r.updated_at),
});
const toTrack = (r: Row): ProgressTrack => ({ ...progressBase(r), name: String(r.name), description: String(r.description), status: r.status as ProgressTrack["status"] });
const toSkill = (r: Row): ProgressSkill => ({ ...progressBase(r), track_id: String(r.track_id), name: String(r.name), description: String(r.description), status: r.status as ProgressSkill["status"] });
const toQuest = (r: Row): ProgressQuest => ({
  ...progressBase(r), track_id: String(r.track_id), skill_id: str(r.skill_id), title: String(r.title), criteria: String(r.criteria),
  difficulty: Number(r.difficulty), cadence: r.cadence as ProgressQuest["cadence"], due_on: str(r.due_on), status: r.status as ProgressQuest["status"],
});
const toEntry = (r: Row): ProgressEntry => ({
  ...progressBase(r), track_id: String(r.track_id), skill_id: str(r.skill_id), quest_id: str(r.quest_id), kind: r.kind as ProgressEntry["kind"],
  note: String(r.note), xp: Number(r.xp), level: num(r.level), period: str(r.period), conversation_id: str(r.conversation_id),
  message_id: str(r.message_id), reviewed_at: str(r.reviewed_at),
});
const PROGRESS_TABLE: Record<ProgressKind, "progress_tracks" | "progress_skills" | "progress_quests" | "progress_entries"> = {
  track: "progress_tracks", skill: "progress_skills", quest: "progress_quests", entry: "progress_entries",
};

const toGrant = (r: Row): ToolGrant => ({
  agent_id: String(r.agent_id), tool_id: String(r.tool_id), mode: r.mode as ToolGrant["mode"], updated_at: String(r.updated_at),
});
const toMcpServer = (r: Row): McpServer => ({
  id: String(r.id), name: String(r.name), endpoint: String(r.endpoint), enabled: bool(r.enabled), tool_risks: json(r.tool_risks, {}),
  tools: json(r.tools, []), created_at: String(r.created_at), updated_at: String(r.updated_at),
});

/* Column lists per table, in schema order: the only source of column names in SQL. */
const COLUMNS = {
  conversations: ["id", "title", "archived", "created_at", "updated_at"],
  messages: ["id", "conversation_id", "role", "content", "provider_id", "model_id", "status", "created_at"],
  memories: ["id", "content", "category", "origin", "review_status", "status", "confidence", "source_message_id",
    "source_document_id", "created_at", "updated_at", "reviewed_at", "scope", "conversation_id", "agent_id", "project"],
  provider_configs: ["id", "kind", "display_name", "endpoint", "enabled", "options", "created_at", "updated_at"],
  settings: ["key", "value"],
  personalities: ["id", "name", "kind", "base_id", "active_version", "created_at", "updated_at"],
  personality_versions: ["personality_id", "version", "document", "note", "created_at"],
  collections: ["id", "name", "description", "created_at", "updated_at"],
  documents: ["id", "collection_id", "original_filename", "title", "title_source", "author", "author_source", "origin", "usage_notes",
    "format", "media_type", "size_bytes", "sha256", "content_sha256", "status", "extraction_confidence", "page_count", "problems",
    "imported_at", "source_updated_at", "updated_at"],
  chunks: ["id", "document_id", "collection_id", "ordinal", "text", "heading", "page_start", "page_end"],
  source_notes: ["id", "document_id", "chunk_id", "kind", "author", "text", "created_at"],
  retrieval_events: ["id", "at", "query", "mode", "collection_ids", "conversation_id", "message_id", "results"],
  conversation_settings: ["conversation_id", "agent_id", "project", "knowledge_mode", "collection_ids", "progression"],
  tool_grants: ["agent_id", "tool_id", "mode", "updated_at"],
  mcp_servers: ["id", "name", "endpoint", "enabled", "tool_risks", "tools", "created_at", "updated_at"],
  progress_tracks: ["id", "name", "description", "status", "review_status", "origin", "created_at", "updated_at"],
  progress_skills: ["id", "track_id", "name", "description", "status", "review_status", "origin", "created_at", "updated_at"],
  progress_quests: ["id", "track_id", "skill_id", "title", "criteria", "difficulty", "cadence", "due_on", "status", "review_status", "origin", "created_at", "updated_at"],
  progress_entries: ["id", "track_id", "skill_id", "quest_id", "kind", "note", "xp", "level", "period", "review_status", "origin",
    "conversation_id", "message_id", "created_at", "updated_at", "reviewed_at"],
} as const satisfies Record<BundleTable, readonly string[]>;

const PRIMARY_KEY: Partial<Record<BundleTable, string[]>> = {
  settings: ["key"],
  personality_versions: ["personality_id", "version"],
  conversation_settings: ["conversation_id"],
  tool_grants: ["agent_id", "tool_id"],
};
const pkOf = (table: BundleTable) => PRIMARY_KEY[table] ?? ["id"];
const JSON_COLUMNS = new Set(["options", "document", "problems", "collection_ids", "results", "tool_risks", "tools"]);

/* Value as stored: booleans → 0/1, objects → JSON text. */
const param = (table: BundleTable, column: string, v: unknown): SqlParam => {
  if (table === "settings" && column === "value") return JSON.stringify(v);
  if (JSON_COLUMNS.has(column)) return JSON.stringify(v ?? (column === "options" || column === "tool_risks" ? {} : []));
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === undefined) return null;
  return v as SqlParam;
};

function upsert(table: BundleTable, row: object, onConflict: "ignore" | "update"): Statement {
  const cols: readonly string[] = COLUMNS[table];
  const pk = pkOf(table);
  const r = row as Record<string, unknown>;
  const conflict = onConflict === "ignore"
    ? "DO NOTHING"
    : "DO UPDATE SET " + cols.filter((c) => !pk.includes(c)).map((c) => `${c} = excluded.${c}`).join(", ");
  return {
    sql: `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")}) ON CONFLICT(${pk.join(", ")}) ${conflict}`,
    params: cols.map((c) => param(table, c, r[c])),
  };
}

const placeholders = (n: number) => Array.from({ length: n }, () => "?").join(", ");
const UPSERT_FILE = "INSERT INTO document_files (document_id, bytes) VALUES (?, ?) ON CONFLICT(document_id) DO UPDATE SET bytes = excluded.bytes";

/* WHERE clauses for a library search filter, on chunks c joined to documents d. */
function filterSql(f: SearchFilter): { sql: string; params: SqlParam[] } | null {
  const parts: string[] = [];
  const params: SqlParam[] = [];
  if (f.collectionIds) {
    if (!f.collectionIds.length) return null; // an empty selection matches nothing
    parts.push(`c.collection_id IN (${placeholders(f.collectionIds.length)})`);
    params.push(...f.collectionIds);
  }
  if (f.format) {
    parts.push("d.format = ?");
    params.push(f.format);
  }
  if (f.author) {
    parts.push("d.author = ? COLLATE NOCASE");
    params.push(f.author);
  }
  return { sql: parts.map((p) => " AND " + p).join(""), params };
}

/* Children before parents, so foreign keys hold at every step. */
const WIPE: Statement[] = [
  "progress_entries", "progress_quests", "progress_skills", "progress_tracks", "retrieval_events", "conversation_settings", "source_notes", "chunk_embeddings", "chunks", "document_files", "documents", "collections",
  "memories", "messages", "conversations", "tool_grants", "mcp_servers", "personality_versions",
].map((t) => ({ sql: `DELETE FROM ${t}` })).concat(
  { sql: "DELETE FROM personalities WHERE kind = 'agent'" },
  ...["personalities", "provider_configs", "settings", "audit_events"].map((t) => ({ sql: `DELETE FROM ${t}` })),
);

export class SqliteStore implements FortressStore {
  constructor(private readonly db: SqlDriver) {}

  private async one<T>(sql: string, params: SqlParam[], map: (r: Row) => T): Promise<T | null> {
    const [r] = await this.db.query(sql, params);
    return r ? map(r) : null;
  }

  /* ---------------------------------------------------------- conversations */
  async listConversations() {
    return (await this.db.query("SELECT * FROM conversations ORDER BY updated_at DESC, id DESC")).map(toConversation);
  }
  async getConversation(id: string) {
    return this.one("SELECT * FROM conversations WHERE id = ?", [id], toConversation);
  }
  async insertConversation(c: Conversation) {
    await this.db.batch([upsert("conversations", c, "ignore")]);
  }
  async updateConversation(id: string, changes: Partial<Pick<Conversation, "title" | "archived" | "updated_at">>) {
    const allowed = (["title", "archived", "updated_at"] as const).filter((k) => changes[k] !== undefined);
    if (!allowed.length) return;
    await this.db.batch([{
      sql: `UPDATE conversations SET ${allowed.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`,
      params: [...allowed.map((k) => param("conversations", k, changes[k])), id],
    }]);
  }
  async deleteConversation(id: string) {
    await this.db.batch([{ sql: "DELETE FROM conversations WHERE id = ?", params: [id] }]);
  }
  async getConversationSettings(id: string): Promise<ConversationSettings> {
    return (await this.one("SELECT * FROM conversation_settings WHERE conversation_id = ?", [id], toConversationSettings))
      ?? { conversation_id: id, ...DEFAULT_CONVERSATION_SETTINGS };
  }
  async putConversationSettings(s: ConversationSettings) {
    await this.db.batch([upsert("conversation_settings", s, "update")]);
  }

  /* ---------------------------------------------------------- messages */
  async listMessages(conversationId: string) {
    return (await this.db.query("SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at, id", [conversationId])).map(toMessage);
  }
  async insertMessage(m: Message) {
    await this.db.batch([upsert("messages", m, "ignore")]);
  }
  async messageExists(id: string) {
    return (await this.db.query("SELECT 1 AS x FROM messages WHERE id = ?", [id])).length > 0;
  }

  /* ---------------------------------------------------------- memories */
  async listMemories() {
    return (await this.db.query("SELECT * FROM memories ORDER BY id")).map(toMemory);
  }
  async getMemory(id: string) {
    return this.one("SELECT * FROM memories WHERE id = ?", [id], toMemory);
  }
  async insertMemory(m: Memory) {
    await this.db.batch([upsert("memories", m, "ignore")]);
  }
  async updateMemory(m: Memory) {
    await this.db.batch([upsert("memories", m, "update")]);
  }
  async deleteMemory(id: string) {
    await this.db.batch([{ sql: "DELETE FROM memories WHERE id = ?", params: [id] }]);
  }
  async documentExists(id: string) {
    return (await this.db.query("SELECT 1 AS x FROM documents WHERE id = ?", [id])).length > 0;
  }

  /* ---------------------------------------------------------- settings */
  async getSettings(): Promise<Settings> {
    const rows = await this.db.query("SELECT key, value FROM settings");
    return Object.fromEntries(rows.map((r) => [String(r.key), json<unknown>(r.value, null)]));
  }
  async setSetting(key: string, value: unknown) {
    checkSetting(key, value);
    await this.db.batch([upsert("settings", { key, value }, "update")]);
  }

  /* ---------------------------------------------------------- providers */
  async listProviderConfigs() {
    return (await this.db.query("SELECT * FROM provider_configs ORDER BY created_at, id")).map(toProvider);
  }
  async getProviderConfig(id: string) {
    return this.one("SELECT * FROM provider_configs WHERE id = ?", [id], toProvider);
  }
  async upsertProviderConfig(p: ProviderConfig) {
    await this.db.batch([upsert("provider_configs", p, "update")]);
  }
  async deleteProviderConfig(id: string) {
    await this.db.batch([{ sql: "DELETE FROM provider_configs WHERE id = ?", params: [id] }]);
  }

  /* ---------------------------------------------------------- personalities */
  async listPersonalities() {
    return (await this.db.query("SELECT * FROM personalities ORDER BY kind = 'agent', name COLLATE NOCASE, id")).map(toPersonality);
  }
  async getPersonality(id: string) {
    return this.one("SELECT * FROM personalities WHERE id = ?", [id], toPersonality);
  }
  async getPersonalityVersion(id: string, version: number) {
    return this.one("SELECT * FROM personality_versions WHERE personality_id = ? AND version = ?", [id, version], toVersion);
  }
  async listPersonalityVersions(id: string) {
    return (await this.db.query("SELECT * FROM personality_versions WHERE personality_id = ? ORDER BY version DESC", [id])).map(toVersion);
  }
  async savePersonalityVersion(p: Personality, v: PersonalityVersion) {
    await this.db.batch([upsert("personalities", p, "update"), upsert("personality_versions", v, "ignore")]);
  }
  async deletePersonality(id: string) {
    await this.db.batch([{ sql: "DELETE FROM personalities WHERE id = ?", params: [id] }]);
  }
  async personalityInUse(id: string) {
    return (await this.db.query("SELECT 1 AS x FROM personalities WHERE base_id = ? LIMIT 1", [id])).length > 0;
  }

  /* ---------------------------------------------------------- collections */
  async listCollections() {
    return (await this.db.query("SELECT * FROM collections ORDER BY name COLLATE NOCASE, id")).map(toCollection);
  }
  async getCollection(id: string) {
    return this.one("SELECT * FROM collections WHERE id = ?", [id], toCollection);
  }
  async findCollectionByName(name: string) {
    return this.one("SELECT * FROM collections WHERE name = ? COLLATE NOCASE", [name], toCollection);
  }
  async insertCollection(c: Collection) {
    await this.db.batch([upsert("collections", c, "ignore")]);
  }
  async updateCollection(id: string, changes: Partial<Pick<Collection, "name" | "description" | "updated_at">>) {
    const keys = (["name", "description", "updated_at"] as const).filter((k) => changes[k] !== undefined);
    if (!keys.length) return;
    await this.db.batch([{ sql: `UPDATE collections SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`, params: [...keys.map((k) => changes[k]!), id] }]);
  }
  async deleteCollection(id: string) {
    await this.db.batch([{ sql: "DELETE FROM collections WHERE id = ?", params: [id] }]);
  }

  /* ---------------------------------------------------------- documents */
  async listDocuments(collectionId?: string) {
    const rows = collectionId
      ? await this.db.query("SELECT * FROM documents WHERE collection_id = ? ORDER BY imported_at DESC, id DESC", [collectionId])
      : await this.db.query("SELECT * FROM documents ORDER BY imported_at DESC, id DESC");
    return rows.map(toDocument);
  }
  async getDocument(id: string) {
    return this.one("SELECT * FROM documents WHERE id = ?", [id], toDocument);
  }
  async findDocumentsByHash(sha256: string, contentSha256: string) {
    return (await this.db.query(
      "SELECT * FROM documents WHERE sha256 = ? OR (content_sha256 <> '' AND content_sha256 = ?) ORDER BY imported_at, id",
      [sha256, contentSha256],
    )).map(toDocument);
  }
  async getDocumentFile(id: string) {
    const [r] = await this.db.query("SELECT bytes FROM document_files WHERE document_id = ?", [id]);
    return r ? bytes(r.bytes) : null;
  }
  async insertDocument(d: LibraryDocument, file: Uint8Array, chunks: Chunk[]) {
    await this.db.batch([
      upsert("documents", d, "ignore"),
      { sql: "INSERT INTO document_files (document_id, bytes) VALUES (?, ?)", params: [d.id, file] },
      ...chunks.map((c) => upsert("chunks", c, "ignore")),
    ]);
  }
  async replaceDocument(d: LibraryDocument, chunks: Chunk[], file?: Uint8Array) {
    await this.db.batch([
      { sql: "DELETE FROM chunks WHERE document_id = ?", params: [d.id] },
      upsert("documents", d, "update"),
      ...(file ? [{ sql: UPSERT_FILE, params: [d.id, file] }] : []),
      ...chunks.map((c) => upsert("chunks", c, "ignore")),
    ]);
  }
  async updateDocument(id: string, changes: Partial<LibraryDocument>) {
    const c = changes as Record<string, unknown>;
    const keys = COLUMNS.documents.filter((k) => k !== "id" && c[k] !== undefined);
    if (!keys.length) return;
    const statements: Statement[] = [{
      sql: `UPDATE documents SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`,
      params: [...keys.map((k) => param("documents", k, c[k])), id],
    }];
    if (changes.collection_id) statements.push({ sql: "UPDATE chunks SET collection_id = ? WHERE document_id = ?", params: [changes.collection_id, id] });
    await this.db.batch(statements);
  }
  async deleteDocument(id: string) {
    await this.db.batch([{ sql: "DELETE FROM documents WHERE id = ?", params: [id] }]);
  }

  /* ---------------------------------------------------------- passages and indexes */
  async listChunks(documentId: string) {
    return (await this.db.query("SELECT * FROM chunks WHERE document_id = ? ORDER BY ordinal", [documentId])).map(toChunk);
  }
  async getChunks(ids: string[]) {
    if (!ids.length) return [];
    return (await this.db.query(`SELECT * FROM chunks WHERE id IN (${placeholders(ids.length)})`, ids)).map(toChunk);
  }
  async keywordSearch(fts: string, filter: SearchFilter, limit: number) {
    const f = filterSql(filter);
    if (!f) return [];
    const rows = await this.db.query(
      `SELECT c.id AS id FROM chunks_fts JOIN chunks c ON c.rowid = chunks_fts.rowid JOIN documents d ON d.id = c.document_id
       WHERE chunks_fts MATCH ?${f.sql} ORDER BY bm25(chunks_fts, 1.0, 0.5), c.id LIMIT ?`,
      [fts, ...f.params, limit],
    );
    return rows.map((r) => String(r.id));
  }
  async listEmbeddings(modelKey: string, filter: SearchFilter) {
    const f = filterSql(filter);
    if (!f) return [];
    const rows = await this.db.query(
      `SELECT e.chunk_id AS chunk_id, e.vector AS vector FROM chunk_embeddings e JOIN chunks c ON c.id = e.chunk_id
       JOIN documents d ON d.id = c.document_id WHERE e.model_key = ?${f.sql}`,
      [modelKey, ...f.params],
    );
    return rows.map((r) => ({ chunk_id: String(r.chunk_id), vector: bytes(r.vector) }));
  }
  async chunksWithoutEmbedding(modelKey: string, documentId?: string) {
    const rows = await this.db.query(
      `SELECT c.* FROM chunks c LEFT JOIN chunk_embeddings e ON e.chunk_id = c.id AND e.model_key = ?
       WHERE e.chunk_id IS NULL${documentId ? " AND c.document_id = ?" : ""} ORDER BY c.document_id, c.ordinal`,
      documentId ? [modelKey, documentId] : [modelKey],
    );
    return rows.map(toChunk);
  }
  async putEmbeddings(modelKey: string, rows: { chunk_id: string; vector: Uint8Array; dims: number }[]) {
    await this.db.batch(rows.map((r) => ({
      sql: "INSERT INTO chunk_embeddings (chunk_id, model_key, dims, vector) VALUES (?, ?, ?, ?) ON CONFLICT(chunk_id, model_key) DO UPDATE SET dims = excluded.dims, vector = excluded.vector",
      params: [r.chunk_id, modelKey, r.dims, r.vector],
    })));
  }
  async countEmbeddings(modelKey: string) {
    const [r] = await this.db.query("SELECT COUNT(*) AS n FROM chunk_embeddings WHERE model_key = ?", [modelKey]);
    return Number(r?.n ?? 0);
  }
  /* For checks and tests: keyword-index entries in total, or for one document's passages. */
  async keywordIndexCount(documentId?: string) {
    const [r] = documentId
      ? await this.db.query("SELECT COUNT(*) AS n FROM chunks_fts f JOIN chunks c ON c.rowid = f.rowid WHERE c.document_id = ?", [documentId])
      : await this.db.query("SELECT COUNT(*) AS n FROM chunks_fts");
    return Number(r?.n ?? 0);
  }

  async stats(): Promise<StoreStats> {
    const n = async (sql: string) => Number((await this.db.query(sql))[0]?.n ?? 0);
    const docs = await this.db.query("SELECT status, COUNT(*) AS n FROM documents GROUP BY status");
    const byStatus = (s: string) => Number(docs.find((r) => r.status === s)?.n ?? 0);
    const mem = await this.db.query("SELECT status, review_status, COUNT(*) AS n FROM memories GROUP BY status, review_status");
    const memCount = (f: (r: Record<string, unknown>) => boolean) => mem.filter(f).reduce((a, r) => a + Number(r.n), 0);
    let databaseBytes: number | null = null;
    try {
      const [pc] = await this.db.query("PRAGMA page_count");
      const [ps] = await this.db.query("PRAGMA page_size");
      const pages = Number(pc?.page_count), size = Number(ps?.page_size);
      if (Number.isFinite(pages) && Number.isFinite(size)) databaseBytes = pages * size;
    } catch {
      databaseBytes = null;
    }
    const [exp] = await this.db.query(
      "SELECT at, detail FROM audit_events WHERE kind = 'data' AND json_extract(detail, '$.action') = 'export' ORDER BY at DESC, id DESC LIMIT 1",
    );
    return {
      conversations: await n("SELECT COUNT(*) AS n FROM conversations"),
      messages: await n("SELECT COUNT(*) AS n FROM messages"),
      memories: {
        confirmed: memCount((r) => r.status === "active" && r.review_status === "confirmed"),
        pending: memCount((r) => r.status === "active" && r.review_status === "pending"),
        archived: memCount((r) => r.status === "archived"),
      },
      collections: await n("SELECT COUNT(*) AS n FROM collections"),
      documents: { total: docs.reduce((a, r) => a + Number(r.n), 0), indexed: byStatus("indexed"), partial: byStatus("partial"), failed: byStatus("failed"), needs_ocr: byStatus("needs_ocr") },
      chunks: await n("SELECT COUNT(*) AS n FROM chunks"),
      keywordIndexed: await this.keywordIndexCount(),
      originalsBytes: await n("SELECT COALESCE(SUM(length(bytes)), 0) AS n FROM document_files"),
      databaseBytes,
      lastExport: exp ? { at: String(exp.at), detail: json<Record<string, unknown>>(exp.detail, {}) } : null,
    };
  }

  /* ---------------------------------------------------------- retrieval and notes */
  async insertRetrievalEvent(e: RetrievalEvent) {
    await this.db.batch([upsert("retrieval_events", e, "ignore")]);
  }
  async listRetrievalEvents(filter: { messageId?: string; conversationId?: string; limit?: number }) {
    const where = filter.messageId ? "WHERE message_id = ?" : filter.conversationId ? "WHERE conversation_id = ?" : "";
    const params: SqlParam[] = filter.messageId ? [filter.messageId] : filter.conversationId ? [filter.conversationId] : [];
    const limit = Math.max(1, Math.min(filter.limit ?? 100, 1000));
    return (await this.db.query(`SELECT * FROM retrieval_events ${where} ORDER BY at DESC, id DESC LIMIT ?`, [...params, limit])).map(toRetrieval);
  }
  async listSourceNotes(documentId: string) {
    return (await this.db.query("SELECT * FROM source_notes WHERE document_id = ? ORDER BY created_at, id", [documentId])).map(toNote);
  }
  async insertSourceNote(n: SourceNote) {
    await this.db.batch([upsert("source_notes", n, "ignore")]);
  }
  async deleteSourceNote(id: string) {
    await this.db.batch([{ sql: "DELETE FROM source_notes WHERE id = ?", params: [id] }]);
  }

  /* ---------------------------------------------------------- progression (D10) */
  async listProgress(): Promise<ProgressData> {
    const q = (sql: string) => this.db.query(sql);
    return {
      tracks: (await q("SELECT * FROM progress_tracks ORDER BY created_at, id")).map(toTrack),
      skills: (await q("SELECT * FROM progress_skills ORDER BY created_at, id")).map(toSkill),
      quests: (await q("SELECT * FROM progress_quests ORDER BY created_at, id")).map(toQuest),
      entries: (await q("SELECT * FROM progress_entries ORDER BY created_at, id")).map(toEntry),
    };
  }
  async putProgress(kind: ProgressKind, row: ProgressTrack | ProgressSkill | ProgressQuest | ProgressEntry) {
    await this.db.batch([upsert(PROGRESS_TABLE[kind], row, "update")]);
  }
  async deleteProgress(kind: ProgressKind, id: string) {
    await this.db.batch([{ sql: `DELETE FROM ${PROGRESS_TABLE[kind]} WHERE id = ?`, params: [id] }]);
  }

  /* ---------------------------------------------------------- audit */
  /* ---------------------------------------------------------- tools */
  async listToolGrants(agentId?: string) {
    const rows = agentId
      ? await this.db.query("SELECT * FROM tool_grants WHERE agent_id = ? ORDER BY tool_id", [agentId])
      : await this.db.query("SELECT * FROM tool_grants ORDER BY agent_id, tool_id");
    return rows.map(toGrant);
  }
  async putToolGrant(g: ToolGrant) {
    await this.db.batch([upsert("tool_grants", g, "update")]);
  }
  async deleteToolGrant(agentId: string, toolId: string) {
    await this.db.batch([{ sql: "DELETE FROM tool_grants WHERE agent_id = ? AND tool_id = ?", params: [agentId, toolId] }]);
  }
  async listMcpServers() {
    return (await this.db.query("SELECT * FROM mcp_servers ORDER BY created_at, id")).map(toMcpServer);
  }
  async getMcpServer(id: string) {
    return this.one("SELECT * FROM mcp_servers WHERE id = ?", [id], toMcpServer);
  }
  async upsertMcpServer(s: McpServer) {
    await this.db.batch([upsert("mcp_servers", s, "update")]);
  }
  async deleteMcpServer(id: string) {
    await this.db.batch([
      { sql: "DELETE FROM tool_grants WHERE tool_id LIKE ?", params: [`mcp.${id}.%`] },
      { sql: "DELETE FROM mcp_servers WHERE id = ?", params: [id] },
    ]);
  }

  async appendAudit(e: AuditEvent) {
    await this.db.batch([{
      sql: "INSERT INTO audit_events (id, at, kind, detail) VALUES (?, ?, ?, ?)",
      params: [e.id, e.at, e.kind, JSON.stringify(e.detail)],
    }]);
  }
  async clearAudit() {
    const keep = "SELECT id FROM audit_events WHERE kind = 'data' AND json_extract(detail, '$.action') = 'export' ORDER BY at DESC, id DESC LIMIT 1";
    const [row] = await this.db.query(`SELECT COUNT(*) AS n FROM audit_events WHERE id NOT IN (${keep})`);
    await this.db.batch([{ sql: `DELETE FROM audit_events WHERE id NOT IN (${keep})` }]);
    return Number(row?.n ?? 0);
  }
  async listAudit(limit: number) {
    const rows = await this.db.query("SELECT * FROM audit_events ORDER BY at DESC, id DESC LIMIT ?", [Math.max(1, Math.min(limit, 1000))]);
    return rows.map((r): AuditEvent => ({ id: String(r.id), at: String(r.at), kind: r.kind as AuditEvent["kind"], detail: json<Record<string, unknown>>(r.detail, {}) }));
  }

  /* ---------------------------------------------------------- export / import */
  /* Everything, or one collection with its documents, passages, notes and originals. */
  async exportData(collectionId?: string): Promise<BundleData> {
    const q = (sql: string, params: SqlParam[] = []) => this.db.query(sql, params);
    const data = emptyBundleData();
    if (collectionId) {
      data.collections = (await q("SELECT * FROM collections WHERE id = ?", [collectionId])).map(toCollection);
      data.documents = (await q("SELECT * FROM documents WHERE collection_id = ? ORDER BY id", [collectionId])).map(toDocument);
      data.chunks = (await q("SELECT * FROM chunks WHERE collection_id = ? ORDER BY id", [collectionId])).map(toChunk);
      data.source_notes = (await q("SELECT n.* FROM source_notes n JOIN documents d ON d.id = n.document_id WHERE d.collection_id = ? ORDER BY n.id", [collectionId])).map(toNote);
      for (const r of await q("SELECT f.document_id AS id, f.bytes AS bytes FROM document_files f JOIN documents d ON d.id = f.document_id WHERE d.collection_id = ?", [collectionId])) {
        data.originals[String(r.id)] = bytes(r.bytes);
      }
      return data;
    }
    data.conversations = (await q("SELECT * FROM conversations ORDER BY id")).map(toConversation);
    data.messages = (await q("SELECT * FROM messages ORDER BY id")).map(toMessage);
    data.memories = (await q("SELECT * FROM memories ORDER BY id")).map(toMemory);
    data.provider_configs = (await q("SELECT * FROM provider_configs ORDER BY id")).map(toProvider);
    data.settings = (await q("SELECT key, value FROM settings ORDER BY key")).map((x) => ({ key: String(x.key), value: json<unknown>(x.value, null) }));
    data.personalities = (await q("SELECT * FROM personalities ORDER BY id")).map(toPersonality);
    data.personality_versions = (await q("SELECT * FROM personality_versions ORDER BY personality_id, version")).map(toVersion);
    data.collections = (await q("SELECT * FROM collections ORDER BY id")).map(toCollection);
    data.documents = (await q("SELECT * FROM documents ORDER BY id")).map(toDocument);
    data.chunks = (await q("SELECT * FROM chunks ORDER BY id")).map(toChunk);
    data.source_notes = (await q("SELECT * FROM source_notes ORDER BY id")).map(toNote);
    data.retrieval_events = (await q("SELECT * FROM retrieval_events ORDER BY id")).map(toRetrieval);
    data.conversation_settings = (await q("SELECT * FROM conversation_settings ORDER BY conversation_id")).map(toConversationSettings);
    data.tool_grants = (await q("SELECT * FROM tool_grants ORDER BY agent_id, tool_id")).map(toGrant);
    data.mcp_servers = (await q("SELECT * FROM mcp_servers ORDER BY id")).map(toMcpServer);
    data.progress_tracks = (await q("SELECT * FROM progress_tracks ORDER BY id")).map(toTrack);
    data.progress_skills = (await q("SELECT * FROM progress_skills ORDER BY id")).map(toSkill);
    data.progress_quests = (await q("SELECT * FROM progress_quests ORDER BY id")).map(toQuest);
    data.progress_entries = (await q("SELECT * FROM progress_entries ORDER BY id")).map(toEntry);
    for (const r of await q("SELECT document_id AS id, bytes FROM document_files")) data.originals[String(r.id)] = bytes(r.bytes);
    return data;
  }

  async knownIds(): Promise<KnownIds> {
    const ids = async (sql: string) => new Set((await this.db.query(sql)).map((r) => String(r.k)));
    return {
      conversationIds: await ids("SELECT id AS k FROM conversations"),
      messageIds: await ids("SELECT id AS k FROM messages"),
      personalityKinds: new Map((await this.db.query("SELECT id, kind FROM personalities")).map((r) => [String(r.id), r.kind as Personality["kind"]])),
      collectionIds: await ids("SELECT id AS k FROM collections"),
      documentCollections: new Map((await this.db.query("SELECT id, collection_id FROM documents")).map((r) => [String(r.id), String(r.collection_id)])),
      chunkIds: await ids("SELECT id AS k FROM chunks"),
      progressTrackIds: await ids("SELECT id AS k FROM progress_tracks"),
      progressSkillTracks: new Map((await this.db.query("SELECT id, track_id FROM progress_skills")).map((r) => [String(r.id), String(r.track_id)])),
      progressQuestIds: await ids("SELECT id AS k FROM progress_quests"),
    };
  }

  /* Rows must already be validated (core parseBundle). One transaction.
     The keyword index follows the passages automatically; semantic vectors are rebuilt later. */
  async importData(data: BundleData, strategy: MergeStrategy): Promise<ImportCounts> {
    const counts = {} as ImportCounts;
    const statements: Statement[] = [];
    const skippedDocs = new Set<string>();
    const writtenDocs = new Set<string>();
    for (const table of BUNDLE_TABLES) {
      const pk = pkOf(table);
      const existing = new Set((await this.db.query(`SELECT ${pk.join(" || '/' || ")} AS k FROM ${table}`)).map((r) => String(r.k)));
      counts[table] = { inserted: 0, replaced: 0, skipped: 0 };
      let rows = data[table] as object[];
      // core personalities before the agents that inherit from them
      if (table === "personalities") rows = [...rows].sort((a, b) => Number((a as Personality).kind === "agent") - Number((b as Personality).kind === "agent"));
      for (const row of rows) {
        const r = row as Record<string, unknown>;
        const key = pk.map((k) => String(r[k])).join("/");
        if (table === "chunks" && skippedDocs.has(String(r.document_id))) {
          counts[table].skipped++;
          continue;
        }
        // versions are immutable: an existing version is never overwritten
        if (!existing.has(key)) counts[table].inserted++;
        else if (strategy === "replace" && table !== "personality_versions") counts[table].replaced++;
        else {
          counts[table].skipped++;
          if (table === "documents") skippedDocs.add(key);
          continue;
        }
        if (table === "settings") checkSetting(key, (row as { value: unknown }).value);
        if (table === "documents") {
          writtenDocs.add(key);
          if (existing.has(key)) statements.push({ sql: "DELETE FROM chunks WHERE document_id = ?", params: [key] });
        }
        statements.push(upsert(table, row, strategy === "replace" ? "update" : "ignore"));
      }
    }
    counts.originals = { inserted: 0, replaced: 0, skipped: 0 };
    for (const [id, file] of Object.entries(data.originals)) {
      if (!writtenDocs.has(id)) {
        counts.originals.skipped++;
        continue;
      }
      counts.originals.inserted++;
      statements.push({ sql: UPSERT_FILE, params: [id, file] });
    }
    await this.db.batch(statements);
    return counts;
  }

  async wipe() {
    await this.db.batch(WIPE);
  }
}
