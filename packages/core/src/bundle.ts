/* Export bundle format (contracts/bundle-spec.md). Pure: works on a map of
   file name → text. Zipping and unzipping happen outside core. */

import conversationSchema from "../../../contracts/json-schema/conversation.schema.json";
import manifestSchema from "../../../contracts/json-schema/manifest.schema.json";
import memorySchema from "../../../contracts/json-schema/memory.schema.json";
import messageSchema from "../../../contracts/json-schema/message.schema.json";
import providerConfigSchema from "../../../contracts/json-schema/provider-config.schema.json";
import settingSchema from "../../../contracts/json-schema/setting.schema.json";
import { type Schema, validate } from "./schema.ts";
import type { Conversation, Iso, Memory, Message, ProviderConfig } from "./types.ts";

export const BUNDLE_FORMAT = "fortress-bundle";
export const BUNDLE_FORMAT_VERSION = 1;

export interface SettingRow {
  key: string;
  value: unknown;
}

export interface BundleData {
  conversations: Conversation[];
  messages: Message[];
  memories: Memory[];
  provider_configs: ProviderConfig[];
  settings: SettingRow[];
}

export type BundleTable = keyof BundleData;
export const BUNDLE_TABLES: BundleTable[] = ["conversations", "messages", "memories", "provider_configs", "settings"];

const SCHEMAS: Record<BundleTable, Schema> = {
  conversations: conversationSchema as Schema,
  messages: messageSchema as Schema,
  memories: memorySchema as Schema,
  provider_configs: providerConfigSchema as Schema,
  settings: settingSchema as Schema,
};

export interface Manifest {
  format: string;
  format_version: number;
  app_version: string;
  created_at: Iso;
  counts: Record<string, number>;
}

const fileOf = (table: BundleTable) => `data/${table}.jsonl`;
const keyOf = (row: object): string => String((row as { id?: string; key?: string }).id ?? (row as { key: string }).key);

export function buildBundle(data: BundleData, appVersion: string, createdAt: Iso): Record<string, string> {
  const files: Record<string, string> = {};
  const counts: Record<string, number> = {};
  for (const table of BUNDLE_TABLES) {
    const rows = [...(data[table] as object[])].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0));
    counts[table] = rows.length;
    files[fileOf(table)] = rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : "");
  }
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

/* Validate everything before anything is written. `known` holds IDs already in the
   database, which bundle rows may refer to. */
export function parseBundle(
  files: Record<string, string>,
  known: { conversationIds?: Set<string>; messageIds?: Set<string> } = {},
): ParseResult {
  const fail = (code: BundleErrorCode, file: string, message: string, line?: number): ParseResult => ({
    ok: false,
    error: { code, file, message, ...(line !== undefined ? { line } : {}) },
  });

  const rawManifest = files["manifest.json"];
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

  const data = { conversations: [], messages: [], memories: [], provider_configs: [], settings: [] } as unknown as BundleData;
  for (const table of BUNDLE_TABLES) {
    const file = fileOf(table);
    const text = files[file] ?? "";
    const lines = text.split("\n");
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
      rows.push(row);
    }
    (data[table] as unknown[]) = rows;
  }

  const conversationIds = new Set([...(known.conversationIds ?? []), ...data.conversations.map((c) => c.id)]);
  for (let i = 0; i < data.messages.length; i++) {
    const m = data.messages[i]!;
    if (!conversationIds.has(m.conversation_id)) {
      return fail("dangling-reference", fileOf("messages"), `Message ${m.id} refers to a conversation that does not exist.`, i + 1);
    }
  }
  const messageIds = new Set([...(known.messageIds ?? []), ...data.messages.map((m) => m.id)]);
  for (let i = 0; i < data.memories.length; i++) {
    const m = data.memories[i]!;
    if (m.source_message_id !== null && !messageIds.has(m.source_message_id)) {
      return fail("dangling-reference", fileOf("memories"), `Memory ${m.id} cites a message that does not exist.`, i + 1);
    }
  }
  // Importing a file must never switch on a network connection.
  data.provider_configs = data.provider_configs.map((p) => ({ ...p, enabled: false }));
  return { ok: true, manifest: manifest as Manifest, data };
}

export type MergeStrategy = "skip" | "replace";

export type ImportCounts = Record<BundleTable, { inserted: number; replaced: number; skipped: number }>;
