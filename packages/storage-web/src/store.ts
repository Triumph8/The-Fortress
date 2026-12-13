/* FortressStore on SQLite. Same schema (contracts/sqlite) as the iOS app will use. */

import {
  type AuditEvent, BUNDLE_TABLES, type BundleData, type BundleTable, checkSetting, type Conversation,
  type FortressStore, type ImportCounts, type Memory, type MergeStrategy, type Message, type ProviderConfig,
  type Settings,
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
  confidence: r.confidence === null ? null : Number(r.confidence), source_message_id: str(r.source_message_id),
  source_document_id: str(r.source_document_id), created_at: String(r.created_at), updated_at: String(r.updated_at),
  reviewed_at: str(r.reviewed_at),
});
const toProvider = (r: Row): ProviderConfig => ({
  id: String(r.id), kind: String(r.kind), display_name: String(r.display_name), endpoint: String(r.endpoint),
  enabled: bool(r.enabled), options: json(r.options, {}), created_at: String(r.created_at), updated_at: String(r.updated_at),
});

/* Column lists per table, in schema order: the only source of column names in SQL. */
const COLUMNS = {
  conversations: ["id", "title", "archived", "created_at", "updated_at"],
  messages: ["id", "conversation_id", "role", "content", "provider_id", "model_id", "status", "created_at"],
  memories: ["id", "content", "category", "origin", "review_status", "status", "confidence", "source_message_id",
    "source_document_id", "created_at", "updated_at", "reviewed_at"],
  provider_configs: ["id", "kind", "display_name", "endpoint", "enabled", "options", "created_at", "updated_at"],
  settings: ["key", "value"],
} as const satisfies Record<BundleTable, readonly string[]>;

/* Value as stored: booleans → 0/1, objects → JSON text. */
const param = (table: BundleTable, column: string, v: unknown): SqlParam => {
  if (table === "settings" && column === "value") return JSON.stringify(v);
  if (column === "options") return JSON.stringify(v ?? {});
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === undefined) return null;
  return v as SqlParam;
};

function upsert(table: BundleTable, row: object, onConflict: "ignore" | "update"): Statement {
  const cols = COLUMNS[table];
  const pk = table === "settings" ? "key" : "id";
  const r = row as Record<string, unknown>;
  const conflict = onConflict === "ignore"
    ? "DO NOTHING"
    : "DO UPDATE SET " + cols.filter((c) => c !== pk).map((c) => `${c} = excluded.${c}`).join(", ");
  return {
    sql: `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")}) ON CONFLICT(${pk}) ${conflict}`,
    params: cols.map((c) => param(table, c, r[c])),
  };
}

export class SqliteStore implements FortressStore {
  constructor(private readonly db: SqlDriver) {}

  /* ---------------------------------------------------------- conversations */
  async listConversations() {
    return (await this.db.query("SELECT * FROM conversations ORDER BY updated_at DESC, id DESC")).map(toConversation);
  }
  async getConversation(id: string) {
    const [r] = await this.db.query("SELECT * FROM conversations WHERE id = ?", [id]);
    return r ? toConversation(r) : null;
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
    const [r] = await this.db.query("SELECT * FROM memories WHERE id = ?", [id]);
    return r ? toMemory(r) : null;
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
  async documentExists(_id: string) {
    return false; // documents arrive in Phase 4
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
    const [r] = await this.db.query("SELECT * FROM provider_configs WHERE id = ?", [id]);
    return r ? toProvider(r) : null;
  }
  async upsertProviderConfig(p: ProviderConfig) {
    await this.db.batch([upsert("provider_configs", p, "update")]);
  }
  async deleteProviderConfig(id: string) {
    await this.db.batch([{ sql: "DELETE FROM provider_configs WHERE id = ?", params: [id] }]);
  }

  /* ---------------------------------------------------------- audit */
  async appendAudit(e: AuditEvent) {
    await this.db.batch([{
      sql: "INSERT INTO audit_events (id, at, kind, detail) VALUES (?, ?, ?, ?)",
      params: [e.id, e.at, e.kind, JSON.stringify(e.detail)],
    }]);
  }
  async listAudit(limit: number) {
    const rows = await this.db.query("SELECT * FROM audit_events ORDER BY at DESC, id DESC LIMIT ?", [Math.max(1, Math.min(limit, 1000))]);
    return rows.map((r): AuditEvent => ({ id: String(r.id), at: String(r.at), kind: r.kind as AuditEvent["kind"], detail: json<Record<string, unknown>>(r.detail, {}) }));
  }

  /* ---------------------------------------------------------- export / import */
  async exportData(): Promise<BundleData> {
    const [conversations, messages, memories, provider_configs, settings] = await Promise.all([
      this.db.query("SELECT * FROM conversations ORDER BY id").then((r) => r.map(toConversation)),
      this.db.query("SELECT * FROM messages ORDER BY id").then((r) => r.map(toMessage)),
      this.db.query("SELECT * FROM memories ORDER BY id").then((r) => r.map(toMemory)),
      this.db.query("SELECT * FROM provider_configs ORDER BY id").then((r) => r.map(toProvider)),
      this.db.query("SELECT key, value FROM settings ORDER BY key").then((r) => r.map((x) => ({ key: String(x.key), value: json<unknown>(x.value, null) }))),
    ]);
    return { conversations, messages, memories, provider_configs, settings };
  }

  async conversationIds() {
    return new Set((await this.db.query("SELECT id FROM conversations")).map((r) => String(r.id)));
  }
  async messageIds() {
    return new Set((await this.db.query("SELECT id FROM messages")).map((r) => String(r.id)));
  }

  /* Rows must already be validated (core parseBundle). One transaction. */
  async importData(data: BundleData, strategy: MergeStrategy): Promise<ImportCounts> {
    const counts = {} as ImportCounts;
    const statements: Statement[] = [];
    for (const table of BUNDLE_TABLES) {
      const pk = table === "settings" ? "key" : "id";
      const existing = new Set((await this.db.query(`SELECT ${pk} AS k FROM ${table}`)).map((r) => String(r.k)));
      counts[table] = { inserted: 0, replaced: 0, skipped: 0 };
      for (const row of data[table] as object[]) {
        const key = String((row as Record<string, unknown>)[pk]);
        if (!existing.has(key)) counts[table].inserted++;
        else if (strategy === "replace") counts[table].replaced++;
        else {
          counts[table].skipped++;
          continue;
        }
        if (table === "settings") checkSetting(key, (row as { value: unknown }).value);
        statements.push(upsert(table, row, strategy === "replace" ? "update" : "ignore"));
      }
    }
    await this.db.batch(statements);
    return counts;
  }

  async wipe() {
    await this.db.batch(
      ["messages", "memories", "conversations", "provider_configs", "settings", "audit_events"].map((t) => ({ sql: `DELETE FROM ${t}` })),
    );
  }
}
