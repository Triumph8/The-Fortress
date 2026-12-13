/* What core needs from persistent storage. storage-web implements it on SQLite in
   the browser; the iOS app will implement the same contract on SQLite with GRDB. */

import type { BundleData, ImportCounts, MergeStrategy } from "./bundle.ts";
import type { MemoryRepository } from "./memory.ts";
import type { AuditEvent, Conversation, Message, ProviderConfig, Settings } from "./types.ts";

export interface FortressStore extends MemoryRepository {
  listConversations(): Promise<Conversation[]>; // newest updated first
  getConversation(id: string): Promise<Conversation | null>;
  insertConversation(c: Conversation): Promise<void>;
  updateConversation(id: string, changes: Partial<Pick<Conversation, "title" | "archived" | "updated_at">>): Promise<void>;
  deleteConversation(id: string): Promise<void>; // cascades to messages

  listMessages(conversationId: string): Promise<Message[]>; // oldest first
  insertMessage(m: Message): Promise<void>;

  listMemories(): Promise<import("./types.ts").Memory[]>;

  getSettings(): Promise<Settings>;
  setSetting(key: string, value: unknown): Promise<void>;

  listProviderConfigs(): Promise<ProviderConfig[]>;
  getProviderConfig(id: string): Promise<ProviderConfig | null>;
  upsertProviderConfig(p: ProviderConfig): Promise<void>;
  deleteProviderConfig(id: string): Promise<void>;

  appendAudit(e: AuditEvent): Promise<void>;
  listAudit(limit: number): Promise<AuditEvent[]>; // newest first

  exportData(): Promise<BundleData>;
  conversationIds(): Promise<Set<string>>;
  messageIds(): Promise<Set<string>>;
  importData(data: BundleData, strategy: MergeStrategy): Promise<ImportCounts>; // one transaction
  wipe(): Promise<void>; // delete all user data (keeps the schema)
}
