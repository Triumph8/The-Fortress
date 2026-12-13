/* Core entities. Field names match contracts/sqlite and contracts/json-schema exactly. */

export type Iso = string; // ISO-8601 UTC with milliseconds

export interface Conversation {
  id: string;
  title: string;
  archived: boolean;
  created_at: Iso;
  updated_at: Iso;
}

export type MessageRole = "user" | "assistant" | "system" | "tool";
export type MessageStatus = "complete" | "partial" | "error";

export interface Message {
  id: string;
  conversation_id: string;
  role: MessageRole;
  content: string;
  provider_id: string | null;
  model_id: string | null;
  status: MessageStatus;
  created_at: Iso;
}

export type MemoryOrigin = "user_stated" | "imported" | "inferred" | "unverified";
export type ReviewStatus = "pending" | "confirmed" | "rejected";
export type MemoryStatus = "active" | "archived";

export interface Memory {
  id: string;
  content: string;
  category: string;
  origin: MemoryOrigin;
  review_status: ReviewStatus;
  status: MemoryStatus;
  confidence: number | null;
  source_message_id: string | null;
  source_document_id: string | null;
  created_at: Iso;
  updated_at: Iso;
  reviewed_at: Iso | null;
}

export interface ProviderConfig {
  id: string;
  kind: string;
  display_name: string;
  endpoint: string;
  enabled: boolean;
  options: Record<string, unknown>;
  created_at: Iso;
  updated_at: Iso;
}

export type AuditKind = "egress" | "tool" | "approval" | "data";

export interface AuditEvent {
  id: string;
  at: Iso;
  kind: AuditKind;
  detail: Record<string, unknown>;
}

export type Settings = Record<string, unknown>;

export interface Persona {
  id: string;
  name: string;
  version: number;
  system_prompt: string;
  guardrails: string[];
}

/* Injected so core never touches the real clock or random source directly. */
export interface Clock {
  nowMs(): number;
}

export const isoFromMs = (ms: number): Iso => new Date(ms).toISOString();
