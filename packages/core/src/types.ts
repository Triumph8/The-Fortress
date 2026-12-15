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
export type MemoryScope = "working" | "long_term" | "project" | "preference" | "agent";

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
  scope: MemoryScope;
  conversation_id: string | null; // working memory: its conversation
  agent_id: string | null; // agent memory: its agent personality
  project: string; // project memory: the project label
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

/* ------------------------------------------------------------ personality (personality-spec) */

export interface PersonalityDocument {
  format: "fortress-personality";
  format_version: 1;
  name: string;
  identity: string;
  principles: string[];
  communication: string[];
  influences: string[];
  progression: { enabled: boolean; instructions: string };
  domains: { name: string; instructions: string }[];
  preferences: string[];
  safety: string[];
}

export interface Personality {
  id: string;
  name: string;
  kind: "core" | "agent";
  base_id: string | null;
  active_version: number;
  created_at: Iso;
  updated_at: Iso;
}

export interface PersonalityVersion {
  personality_id: string;
  version: number;
  document: PersonalityDocument;
  note: string;
  created_at: Iso;
}

/* ------------------------------------------------------------ knowledge (knowledge-spec) */

export interface Collection {
  id: string;
  name: string;
  description: string;
  created_at: Iso;
  updated_at: Iso;
}

export type DocumentFormat = "txt" | "markdown" | "html" | "docx" | "epub" | "pdf" | "image";
export type DocumentStatus = "indexed" | "partial" | "failed" | "needs_ocr";

export interface Problem {
  level: "warning" | "error";
  message: string;
}

export interface LibraryDocument {
  id: string;
  collection_id: string;
  original_filename: string;
  title: string;
  title_source: "detected" | "filename" | "user";
  author: string;
  author_source: "detected" | "user" | "none";
  origin: string;
  usage_notes: string;
  format: DocumentFormat;
  media_type: string;
  size_bytes: number;
  sha256: string;
  content_sha256: string;
  status: DocumentStatus;
  extraction_confidence: number | null;
  page_count: number | null;
  problems: Problem[];
  imported_at: Iso;
  source_updated_at: Iso | null;
  updated_at: Iso;
}

export interface Chunk {
  id: string;
  document_id: string;
  collection_id: string;
  ordinal: number;
  text: string;
  heading: string;
  page_start: number | null;
  page_end: number | null;
}

export type NoteKind = "quotation" | "summary" | "interpretation" | "inference";

export interface SourceNote {
  id: string;
  document_id: string;
  chunk_id: string | null;
  kind: NoteKind;
  author: "user" | "ai";
  text: string;
  created_at: Iso;
}

export interface RetrievalResultRef {
  chunk_id: string;
  document_id: string;
  rank: number;
  score: number;
  sources: ("keyword" | "semantic")[];
  citation: string;
}

export interface RetrievalEvent {
  id: string;
  at: Iso;
  query: string;
  mode: "keyword" | "hybrid";
  collection_ids: string[];
  conversation_id: string | null;
  message_id: string | null;
  results: RetrievalResultRef[];
}

export interface ConversationSettings {
  conversation_id: string;
  agent_id: string | null;
  project: string;
  knowledge_mode: "off" | "all" | "collections";
  collection_ids: string[];
  /* A System session (progression-spec §1); counts only while progression.enabled is on. */
  progression: boolean;
}
