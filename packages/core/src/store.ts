/* What core needs from persistent storage. packages/storage implements it on SQLite (SqliteStore);
   storage-web runs that on sqlite-wasm in the browser, storage-native on expo-sqlite on the iPhone. */

import type { BundleData, ImportCounts, KnownIds, MergeStrategy } from "./bundle.ts";
import type { KnowledgeRepository } from "./knowledge.ts";
import type { MemoryRepository } from "./memory.ts";
import type { PersonalityRepository } from "./personality.ts";
import type { ProgressionRepository } from "./progression.ts";
import type { McpServer, ToolGrant } from "./tools.ts";
import type { AuditEvent, Conversation, ConversationSettings, Message, ProviderConfig, Settings } from "./types.ts";

export const DEFAULT_CONVERSATION_SETTINGS: Omit<ConversationSettings, "conversation_id"> = {
  agent_id: null, project: "", knowledge_mode: "off", collection_ids: [], progression: false,
};

/* What is stored, counted. `databaseBytes` is null where the engine cannot tell. */
export interface StoreStats {
  conversations: number;
  messages: number;
  memories: { confirmed: number; pending: number; archived: number };
  collections: number;
  documents: { total: number; indexed: number; partial: number; failed: number; needs_ocr: number };
  chunks: number;
  keywordIndexed: number;
  originalsBytes: number;
  databaseBytes: number | null;
  lastExport: { at: string; detail: Record<string, unknown> } | null; // the newest full export (audit log)
}

export interface FortressStore extends MemoryRepository, PersonalityRepository, KnowledgeRepository, ProgressionRepository {
  listConversations(): Promise<Conversation[]>; // newest updated first
  getConversation(id: string): Promise<Conversation | null>;
  insertConversation(c: Conversation): Promise<void>;
  updateConversation(id: string, changes: Partial<Pick<Conversation, "title" | "archived" | "updated_at">>): Promise<void>;
  deleteConversation(id: string): Promise<void>; // cascades to messages

  getConversationSettings(id: string): Promise<ConversationSettings>; // defaults when none saved
  putConversationSettings(s: ConversationSettings): Promise<void>;

  listMessages(conversationId: string): Promise<Message[]>; // oldest first
  insertMessage(m: Message): Promise<void>;

  listMemories(): Promise<import("./types.ts").Memory[]>;

  getSettings(): Promise<Settings>;
  setSetting(key: string, value: unknown): Promise<void>;

  listProviderConfigs(): Promise<ProviderConfig[]>;
  getProviderConfig(id: string): Promise<ProviderConfig | null>;
  upsertProviderConfig(p: ProviderConfig): Promise<void>;
  deleteProviderConfig(id: string): Promise<void>;

  listToolGrants(agentId?: string): Promise<ToolGrant[]>;
  putToolGrant(g: ToolGrant): Promise<void>;
  deleteToolGrant(agentId: string, toolId: string): Promise<void>; // back to the default

  listMcpServers(): Promise<McpServer[]>;
  getMcpServer(id: string): Promise<McpServer | null>;
  upsertMcpServer(s: McpServer): Promise<void>;
  deleteMcpServer(id: string): Promise<void>; // and the grants for its tools

  appendAudit(e: AuditEvent): Promise<void>;
  listAudit(limit: number): Promise<AuditEvent[]>; // newest first
  /* Deletes the audit log except the newest full-export record (the backup reminder needs it);
     returns how many entries were deleted. The caller then records that it was cleared. */
  clearAudit(): Promise<number>;

  exportData(collectionId?: string): Promise<BundleData>; // a collection id exports only that collection
  knownIds(): Promise<KnownIds>;
  importData(data: BundleData, strategy: MergeStrategy): Promise<ImportCounts>; // one transaction
  wipe(): Promise<void>; // delete all user data (keeps the schema)

  stats(): Promise<StoreStats>; // counts for the Dashboard (status.ts); cheap COUNT queries only
}
