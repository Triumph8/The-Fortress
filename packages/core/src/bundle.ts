/* Export bundle format (contracts/bundle-spec.md). Pure: works on a map of
   file name → text (or bytes, for original documents). Zipping happens outside core. */

import chunkSchema from "../../../contracts/json-schema/chunk.schema.json";
import collectionSchema from "../../../contracts/json-schema/collection.schema.json";
import conversationSettingsSchema from "../../../contracts/json-schema/conversation-settings.schema.json";
import conversationSchema from "../../../contracts/json-schema/conversation.schema.json";
import documentSchema from "../../../contracts/json-schema/document.schema.json";
import manifestSchema from "../../../contracts/json-schema/manifest.schema.json";
import mcpServerSchema from "../../../contracts/json-schema/mcp-server.schema.json";
import memorySchema from "../../../contracts/json-schema/memory.schema.json";
import messageSchema from "../../../contracts/json-schema/message.schema.json";
import progressEntrySchema from "../../../contracts/json-schema/progress-entry.schema.json";
import progressQuestSchema from "../../../contracts/json-schema/progress-quest.schema.json";
import progressSkillSchema from "../../../contracts/json-schema/progress-skill.schema.json";
import progressTrackSchema from "../../../contracts/json-schema/progress-track.schema.json";
import personalityVersionSchema from "../../../contracts/json-schema/personality-version.schema.json";
import personalitySchema from "../../../contracts/json-schema/personality.schema.json";
import providerConfigSchema from "../../../contracts/json-schema/provider-config.schema.json";
import retrievalEventSchema from "../../../contracts/json-schema/retrieval-event.schema.json";
import settingSchema from "../../../contracts/json-schema/setting.schema.json";
import sourceNoteSchema from "../../../contracts/json-schema/source-note.schema.json";
import toolGrantSchema from "../../../contracts/json-schema/tool-grant.schema.json";
import { checkPersonalityDocument } from "./personality.ts";
import type { ProgressEntry, ProgressQuest, ProgressSkill, ProgressTrack } from "./progression.ts";
import { type Schema, validate } from "./schema.ts";
import type { McpServer, ToolGrant } from "./tools.ts";
import type {
  Chunk, Collection, Conversation, ConversationSettings, Iso, LibraryDocument, Memory, Message, Personality, PersonalityVersion,
  ProviderConfig, RetrievalEvent, SourceNote,
} from "./types.ts";

export const BUNDLE_FORMAT = "fortress-bundle";
export const BUNDLE_FORMAT_VERSION = 4;

export interface SettingRow {
  key: string;
  value: unknown;
}

export interface BundleTables {
  conversations: Conversation[];
  messages: Message[];
  memories: Memory[];
  provider_configs: ProviderConfig[];
  settings: SettingRow[];
  personalities: Personality[];
  personality_versions: PersonalityVersion[];
  collections: Collection[];
  documents: LibraryDocument[];
  chunks: Chunk[];
  source_notes: SourceNote[];
  retrieval_events: RetrievalEvent[];
  conversation_settings: ConversationSettings[];
  tool_grants: ToolGrant[]; // v3
  mcp_servers: McpServer[]; // v3
  progress_tracks: ProgressTrack[]; // v4
  progress_skills: ProgressSkill[]; // v4
  progress_quests: ProgressQuest[]; // v4
  progress_entries: ProgressEntry[]; // v4
}

export interface BundleData extends BundleTables {
  originals: Record<string, Uint8Array>; // document id → original file bytes
}

export type BundleTable = keyof BundleTables;
/* In dependency order: a table only refers to tables before it. */
export const BUNDLE_TABLES: BundleTable[] = [
  "conversations", "messages", "personalities", "personality_versions", "memories", "provider_configs", "settings",
  "collections", "documents", "chunks", "source_notes", "retrieval_events", "conversation_settings", "tool_grants", "mcp_servers",
  "progress_tracks", "progress_skills", "progress_quests", "progress_entries",
];

export const emptyBundleData = (): BundleData => ({
  ...(Object.fromEntries(BUNDLE_TABLES.map((t) => [t, []])) as unknown as BundleTables),
  originals: {},
});

const SCHEMAS: Record<BundleTable, Schema> = {
  conversations: conversationSchema as Schema,
  messages: messageSchema as Schema,
  memories: memorySchema as Schema,
  provider_configs: providerConfigSchema as Schema,
  settings: settingSchema as Schema,
  personalities: personalitySchema as Schema,
  personality_versions: personalityVersionSchema as Schema,
  collections: collectionSchema as Schema,
  documents: documentSchema as Schema,
  chunks: chunkSchema as Schema,
  source_notes: sourceNoteSchema as Schema,
  retrieval_events: retrievalEventSchema as Schema,
  conversation_settings: conversationSettingsSchema as Schema,
  tool_grants: toolGrantSchema as Schema,
  mcp_servers: mcpServerSchema as Schema,
  progress_tracks: progressTrackSchema as Schema,
  progress_skills: progressSkillSchema as Schema,
  progress_quests: progressQuestSchema as Schema,
  progress_entries: progressEntrySchema as Schema,
};

export interface Manifest {
  format: string;
  format_version: number;
  app_version: string;
  created_at: Iso;
  counts: Record<string, number>;
}

const fileOf = (table: BundleTable) => `data/${table}.jsonl`;
const ORIGINALS = "originals/";

/* The primary key a row is sorted by. */
export function rowKey(table: BundleTable, row: object): string {
  const r = row as Record<string, unknown>;
  if (table === "settings") return String(r.key);
  if (table === "personality_versions") return `${r.personality_id}/${String(r.version).padStart(10, "0")}`;
  if (table === "conversation_settings") return String(r.conversation_id);
  if (table === "tool_grants") return `${r.agent_id}/${r.tool_id}`;
  return String(r.id);
}

export function buildBundle(data: BundleData, appVersion: string, createdAt: Iso): Record<string, string | Uint8Array> {
  const files: Record<string, string | Uint8Array> = {};
  const counts: Record<string, number> = {};
  for (const table of BUNDLE_TABLES) {
    const rows = [...(data[table] as object[])].sort((a, b) => {
      const ka = rowKey(table, a);
      const kb = rowKey(table, b);
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
    counts[table] = rows.length;
    files[fileOf(table)] = rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : "");
  }
  for (const [id, bytes] of Object.entries(data.originals)) files[ORIGINALS + id] = bytes;
  counts.originals = Object.keys(data.originals).length;
  const manifest: Manifest = { format: BUNDLE_FORMAT, format_version: BUNDLE_FORMAT_VERSION, app_version: appVersion, created_at: createdAt, counts };
  files["manifest.json"] = JSON.stringify(manifest, null, 2) + "\n";
  return files;
}

export type BundleErrorCode = "invalid-manifest" | "unsupported-version" | "invalid-json" | "invalid-row" | "dangling-reference";

export interface BundleError {
  code: BundleErrorCode;
  file: string;
  line?: number;
  message: string;
}

export type ParseResult = { ok: true; manifest: Manifest; data: BundleData } | { ok: false; error: BundleError };

/* IDs already in the database, which bundle rows may refer to. */
export interface KnownIds {
  conversationIds?: Set<string>;
  messageIds?: Set<string>;
  personalityKinds?: Map<string, Personality["kind"]>;
  collectionIds?: Set<string>;
  documentCollections?: Map<string, string>; // document id → collection id
  chunkIds?: Set<string>;
  progressTrackIds?: Set<string>;
  progressSkillTracks?: Map<string, string>; // skill id → track id
  progressQuestIds?: Set<string>;
}

/* Data files are text; bytes in their place are not valid JSON. */
const text = (v: string | Uint8Array | undefined): string | undefined => (v === undefined || typeof v === "string" ? v : "\u0000");

/* Validate everything before anything is written. */
export function parseBundle(files: Record<string, string | Uint8Array>, known: KnownIds = {}): ParseResult {
  const fail = (code: BundleErrorCode, file: string, message: string, line?: number): ParseResult => ({
    ok: false,
    error: { code, file, message, ...(line !== undefined ? { line } : {}) },
  });

  const rawManifest = text(files["manifest.json"]);
  if (rawManifest === undefined) return fail("invalid-manifest", "manifest.json", "The bundle has no manifest.json.");
  let manifest: unknown;
  try {
    manifest = JSON.parse(rawManifest);
  } catch {
    return fail("invalid-manifest", "manifest.json", "manifest.json is not valid JSON.");
  }
  const mv = manifest as Partial<Manifest> | null;
  if (mv && typeof mv === "object" && mv.format === BUNDLE_FORMAT && typeof mv.format_version === "number" && mv.format_version > BUNDLE_FORMAT_VERSION) {
    return fail("unsupported-version", "manifest.json", `This bundle uses format version ${mv.format_version}; this app reads up to ${BUNDLE_FORMAT_VERSION}.`);
  }
  const manifestProblem = validate(manifestSchema as Schema, manifest);
  if (manifestProblem) return fail("invalid-manifest", "manifest.json", manifestProblem);

  const data = emptyBundleData();
  for (const table of BUNDLE_TABLES) {
    const file = fileOf(table);
    const lines = (text(files[file]) ?? "").split("\n");
    const rows: unknown[] = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!.replace(/\r$/, "");
      if (line.trim() === "") continue;
      let row: unknown;
      try {
        row = JSON.parse(line);
      } catch {
        return fail("invalid-json", file, "Line is not valid JSON.", i + 1);
      }
      const problem = validate(SCHEMAS[table], row);
      if (problem) return fail("invalid-row", file, problem, i + 1);
      if (table === "personality_versions") {
        try {
          checkPersonalityDocument((row as PersonalityVersion).document);
        } catch (e) {
          return fail("invalid-row", file, (e as Error).message, i + 1);
        }
      }
      rows.push(row);
    }
    (data[table] as unknown[]) = rows;
  }
  // Fields added in format 2 take their defaults in older bundles.
  data.memories = data.memories.map((m) => ({ ...m, scope: m.scope ?? "long_term", conversation_id: m.conversation_id ?? null, agent_id: m.agent_id ?? null, project: m.project ?? "" }));
  // ...and in format 4.
  data.conversation_settings = data.conversation_settings.map((s) => ({ ...s, progression: s.progression ?? false }));

  const has = <T>(set: Set<T> | undefined, extra: T[]) => new Set([...(set ?? []), ...extra]);
  const conversationIds = has(known.conversationIds, data.conversations.map((c) => c.id));
  const messageIds = has(known.messageIds, data.messages.map((m) => m.id));
  const kinds = new Map([...(known.personalityKinds ?? []), ...data.personalities.map((p) => [p.id, p.kind] as const)]);
  const collectionIds = has(known.collectionIds, data.collections.map((c) => c.id));
  const docCollections = new Map([...(known.documentCollections ?? []), ...data.documents.map((d) => [d.id, d.collection_id] as const)]);
  const chunkIds = has(known.chunkIds, data.chunks.map((c) => c.id));
  const trackIds = has(known.progressTrackIds, data.progress_tracks.map((t) => t.id));
  const skillTracks = new Map([...(known.progressSkillTracks ?? []), ...data.progress_skills.map((s) => [s.id, s.track_id] as const)]);
  const questIds = has(known.progressQuestIds, data.progress_quests.map((q) => q.id));

  type Check<T> = [BundleTable, (row: T) => string | null];
  const checks: Check<any>[] = [
    ["messages", (m: Message) => (conversationIds.has(m.conversation_id) ? null : `Message ${m.id} refers to a conversation that does not exist.`)],
    ["memories", (m: Memory) =>
      m.source_message_id !== null && !messageIds.has(m.source_message_id) ? `Memory ${m.id} cites a message that does not exist.`
      : m.conversation_id && !conversationIds.has(m.conversation_id) ? `Memory ${m.id} belongs to a conversation that does not exist.`
      : m.agent_id && !kinds.has(m.agent_id) ? `Memory ${m.id} belongs to an agent that does not exist.`
      : null],
    ["personalities", (p: Personality) =>
      p.kind === "agent" && (!p.base_id || kinds.get(p.base_id) !== "core") ? `Agent ${p.id} must inherit from an existing core personality.`
      : p.kind === "core" && p.base_id !== null ? `Core personality ${p.id} cannot have a base.`
      : !data.personality_versions.some((v) => v.personality_id === p.id && v.version === p.active_version) && !known.personalityKinds?.has(p.id)
        ? `Personality ${p.id} has no version ${p.active_version}.`
      : null],
    ["personality_versions", (v: PersonalityVersion) => (kinds.has(v.personality_id) ? null : `A version refers to personality ${v.personality_id}, which does not exist.`)],
    ["documents", (d: LibraryDocument) => (collectionIds.has(d.collection_id) ? null : `Document ${d.id} refers to a collection that does not exist.`)],
    ["chunks", (c: Chunk) =>
      !docCollections.has(c.document_id) ? `Passage ${c.id} refers to a document that does not exist.`
      : docCollections.get(c.document_id) !== c.collection_id ? `Passage ${c.id} is filed under a different collection from its document.`
      : null],
    ["source_notes", (n: SourceNote) =>
      !docCollections.has(n.document_id) ? `Note ${n.id} refers to a document that does not exist.`
      : n.chunk_id !== null && !chunkIds.has(n.chunk_id) ? `Note ${n.id} refers to a passage that does not exist.`
      : null],
    ["retrieval_events", (e: RetrievalEvent) =>
      e.conversation_id !== null && !conversationIds.has(e.conversation_id) ? `Retrieval ${e.id} refers to a conversation that does not exist.`
      : e.message_id !== null && !messageIds.has(e.message_id) ? `Retrieval ${e.id} refers to a message that does not exist.`
      : null],
    ["progress_skills", (s: ProgressSkill) => (trackIds.has(s.track_id) ? null : `Skill ${s.id} refers to a track that does not exist.`)],
    ["progress_quests", (q: ProgressQuest) =>
      !trackIds.has(q.track_id) ? `Quest ${q.id} refers to a track that does not exist.`
      : q.skill_id !== null && skillTracks.get(q.skill_id) !== q.track_id ? `Quest ${q.id} refers to a skill that is not in its track.`
      : null],
    ["progress_entries", (e: ProgressEntry) =>
      !trackIds.has(e.track_id) ? `Progress entry ${e.id} refers to a track that does not exist.`
      : e.skill_id !== null && skillTracks.get(e.skill_id) !== e.track_id ? `Progress entry ${e.id} refers to a skill that is not in its track.`
      : e.quest_id !== null && !questIds.has(e.quest_id) ? `Progress entry ${e.id} refers to a quest that does not exist.`
      : e.conversation_id !== null && !conversationIds.has(e.conversation_id) ? `Progress entry ${e.id} refers to a conversation that does not exist.`
      : e.message_id !== null && !messageIds.has(e.message_id) ? `Progress entry ${e.id} refers to a message that does not exist.`
      : null],
    ["tool_grants", (g: ToolGrant) => (kinds.has(g.agent_id) ? null : `A tool permission refers to agent ${g.agent_id}, which does not exist.`)],
    ["conversation_settings", (s: ConversationSettings) =>
      !conversationIds.has(s.conversation_id) ? `Settings refer to conversation ${s.conversation_id}, which does not exist.`
      : s.agent_id !== null && !kinds.has(s.agent_id) ? `Conversation settings refer to an agent that does not exist.`
      : null],
  ];
  for (const [table, check] of checks) {
    const rows = data[table] as unknown[];
    for (let i = 0; i < rows.length; i++) {
      const problem = check(rows[i]);
      if (problem) return fail("dangling-reference", fileOf(table), problem, i + 1);
    }
  }

  for (const [name, value] of Object.entries(files)) {
    if (!name.startsWith(ORIGINALS)) continue;
    const id = name.slice(ORIGINALS.length);
    if (!docCollections.has(id)) return fail("dangling-reference", name, `An original file belongs to document ${id}, which does not exist.`);
    if (typeof value === "string") return fail("invalid-row", name, "An original file must be stored as bytes.");
    data.originals[id] = value;
  }

  // Importing a file must never switch on a network connection, nor widen a permission.
  data.provider_configs = data.provider_configs.map((p) => ({ ...p, enabled: false }));
  data.mcp_servers = data.mcp_servers.map((s) => ({ ...s, enabled: false }));
  data.tool_grants = data.tool_grants.map((g) => (g.mode === "allow" ? { ...g, mode: "ask" } : g));
  return { ok: true, manifest: manifest as Manifest, data };
}

export type MergeStrategy = "skip" | "replace";

export type ImportCounts = Record<BundleTable | "originals", { inserted: number; replaced: number; skipped: number }>;
