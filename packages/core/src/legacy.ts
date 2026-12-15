/* Converts a Fortress v0.1/v0.2 (Python) JSON export into bundle rows (contracts/legacy-import-spec.md).
   Pure: no storage, no network. The result is validated by parseBundle like any other bundle, and the
   old knowledge notes are returned as Markdown files for the normal library import. Anything that has
   no place in the new model is listed in `report`, never dropped silently. */

import type { BundleData } from "./bundle.ts";
import { emptyBundleData } from "./bundle.ts";
import { blankPersonality, DEFAULT_PERSONALITY_ID } from "./personality.ts";
import type { ConversationSettings, Iso, Memory, MessageRole } from "./types.ts";

export class LegacyImportError extends Error {
  override readonly name = "LegacyImportError";
}

export interface LegacyNote {
  legacyId: number;
  name: string; // file name for the library import
  text: string; // Markdown with front matter (title, date)
  origin: string;
}

export interface LegacyConversion {
  appVersion: string;
  data: BundleData;
  notes: LegacyNote[];
  report: string[];
}

type Row = Record<string, unknown>;

const str = (v: unknown, fallback = "") => (typeof v === "string" ? v : v === null || v === undefined ? fallback : String(v));
const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max - 1) + "…" : s);

/* Legacy timestamps are ISO 8601 with an offset ("2026-12-01T09:00:00+00:00"); bundles need UTC with ms. */
function iso(v: unknown, fallback: Iso): Iso {
  const ms = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : fallback;
}

const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

export function isLegacyExport(value: unknown): boolean {
  return !!value && typeof value === "object" && (value as Row).app === "The Fortress" && typeof (value as Row).tables === "object";
}

/* 53-bit string hash (cyrb53), used only to derive stable IDs, never for security. */
function hash53(s: string, seed: number): number {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/* A UUIDv7 derived from an old row: its creation time, then a hash of table, id and timestamp. The same
   export always converts to the same IDs, so importing it twice with "skip" adds nothing the second time. */
export function legacyRowId(table: string, row: { id?: unknown; created_at?: unknown }): string {
  const key = `${table}:${String(row.id)}:${String(row.created_at)}`;
  const parsed = typeof row.created_at === "string" ? Date.parse(row.created_at) : NaN;
  const ms = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  const t = ms.toString(16).padStart(12, "0").slice(-12);
  const h = hash53(key, 1).toString(16).padStart(14, "0") + hash53(key, 2).toString(16).padStart(14, "0");
  const variant = (8 | (parseInt(h[3]!, 16) & 3)).toString(16);
  return `${t.slice(0, 8)}-${t.slice(8)}-7${h.slice(0, 3)}-${variant}${h.slice(4, 7)}-${h.slice(7, 19)}`;
}

export function convertLegacyExport(value: unknown, ctx: { now: Iso }): LegacyConversion {
  if (!isLegacyExport(value)) throw new LegacyImportError("This is not an export from The Fortress v0.1 or v0.2 (expected a JSON file with \"app\": \"The Fortress\" and \"tables\").");
  const root = value as { version?: unknown; tables: Record<string, unknown> };
  const table = (name: string): Row[] => {
    const t = root.tables[name];
    if (t === undefined) return [];
    if (!Array.isArray(t) || t.some((r) => !r || typeof r !== "object")) throw new LegacyImportError(`The table "${name}" in this export is damaged.`);
    return [...(t as Row[])].sort((a, b) => Number(a.id) - Number(b.id));
  };
  const appVersion = str(root.version, "unknown");
  const data = emptyBundleData();
  const report: string[] = [];
  const now = ctx.now;

  // projects → labels on conversations
  const projects = new Map(table("projects").map((p) => [Number(p.id), clip(str(p.name).trim(), 200)]));

  // agents → agent personalities inheriting the default core
  const agentIds = new Map<number, string>();
  let agentSettingsDropped = 0;
  for (const a of table("agents")) {
    const id = legacyRowId("agents", a);
    agentIds.set(Number(a.id), id);
    const name = clip(str(a.name).trim() || `Agent ${a.id}`, 100);
    const doc = blankPersonality(name);
    const prompt = str(a.system_prompt).trim();
    const description = str(a.description).trim();
    doc.identity = clip(prompt || description, 8000);
    if (prompt && description) doc.preferences = [clip(`Purpose: ${description}`, 1000)];
    const created = iso(a.created_at, now);
    data.personalities.push({ id, name, kind: "agent", base_id: DEFAULT_PERSONALITY_ID, active_version: 1, created_at: created, updated_at: iso(a.updated_at, created) });
    data.personality_versions.push({ personality_id: id, version: 1, document: doc, note: `Converted from a Fortress v${appVersion} agent${a.enabled === 0 ? " (it was disabled)" : ""}`, created_at: created });
    if (str(a.model) || a.provider_id !== null && a.provider_id !== undefined || (a.temperature !== undefined && a.temperature !== 0.7)) agentSettingsDropped++;
  }

  // conversations and messages
  const convIds = new Map<number, string>();
  for (const c of table("conversations")) {
    const id = legacyRowId("conversations", c);
    convIds.set(Number(c.id), id);
    const created = iso(c.created_at, now);
    data.conversations.push({ id, title: clip(str(c.title).trim() || "Conversation", 500), archived: c.archived === 1 || c.archived === true, created_at: created, updated_at: iso(c.updated_at, created) });
    const project = c.project_id !== null && c.project_id !== undefined ? (projects.get(Number(c.project_id)) ?? "") : "";
    const agent = c.agent_id !== null && c.agent_id !== undefined ? (agentIds.get(Number(c.agent_id)) ?? null) : null;
    if (project || agent) {
      const s: ConversationSettings = { conversation_id: id, agent_id: agent, project, knowledge_mode: "off", collection_ids: [], progression: false };
      data.conversation_settings.push(s);
    }
  }
  const msgIds = new Map<number, string>();
  let orphanMessages = 0;
  for (const m of table("messages")) {
    const conversation = convIds.get(Number(m.conversation_id));
    if (!conversation) {
      orphanMessages++;
      continue;
    }
    const role = str(m.role) as MessageRole;
    if (!["user", "assistant", "system"].includes(role)) throw new LegacyImportError(`Message ${m.id} has an unknown role "${role}".`);
    const id = legacyRowId("messages", m);
    msgIds.set(Number(m.id), id);
    data.messages.push({
      id, conversation_id: conversation, role, content: str(m.content), provider_id: null,
      model_id: str(m.model) || null, status: "complete", created_at: iso(m.created_at, now),
    });
  }

  // memories: explicit → user_stated; inferred keeps its review state; a lost source → unverified
  let unverified = 0;
  for (const m of table("memories")) {
    const created = iso(m.created_at, now);
    const source = m.source_message_id !== null && m.source_message_id !== undefined ? (msgIds.get(Number(m.source_message_id)) ?? null) : null;
    const legacyStatus = str(m.status, "active");
    let origin: Memory["origin"] = str(m.source_type) === "inferred" ? "inferred" : "user_stated";
    let review: Memory["review_status"] = legacyStatus === "pending_review" ? "pending" : "confirmed";
    if (origin === "inferred" && !source) {
      origin = "unverified"; // the rule "inferred memories cite their source" can no longer be met
      review = "pending";
      unverified++;
    }
    if (origin === "user_stated") review = "confirmed";
    const confidence = typeof m.confidence === "number" ? m.confidence : null;
    data.memories.push({
      id: legacyRowId("memories", m), content: str(m.content), category: clip(str(m.category, "general"), 200), origin, review_status: review,
      status: legacyStatus === "archived" ? "archived" : "active", confidence, source_message_id: source, source_document_id: null,
      created_at: created, updated_at: iso(m.updated_at, created), reviewed_at: m.reviewed_at ? iso(m.reviewed_at, created) : review === "confirmed" && origin !== "user_stated" ? created : null,
      scope: "long_term", conversation_id: null, agent_id: null, project: "",
    });
  }

  // providers: kept, switched off, without secrets
  let keyNames = 0;
  for (const p of table("ai_providers")) {
    const created = iso(p.created_at, now);
    if (str(p.api_key_env)) keyNames++;
    data.provider_configs.push({
      id: legacyRowId("ai_providers", p), kind: "openai-compatible", display_name: clip(str(p.name).trim() || "Model server", 200), endpoint: clip(str(p.base_url), 2000),
      enabled: false, options: str(p.default_model) ? { default_model: str(p.default_model) } : {}, created_at: created, updated_at: iso(p.updated_at, created),
    });
  }

  // knowledge notes → Markdown files for the library pipeline
  const notes: LegacyNote[] = [];
  for (const d of table("knowledge_documents")) {
    const title = str(d.title).trim() || `Note ${d.id}`;
    const fm = (s: string) => s.replace(/[\r\n]+/g, " ");
    const text = `---\ntitle: ${fm(title)}\ndate: ${iso(d.updated_at ?? d.created_at, now)}\n---\n\n${str(d.content)}\n`;
    const details = [str(d.doc_type) && `type ${str(d.doc_type)}`, str(d.tags) && `tags: ${str(d.tags)}`, str(d.source) && `source: ${str(d.source)}`,
      d.project_id !== null && d.project_id !== undefined && projects.get(Number(d.project_id)) ? `project: ${projects.get(Number(d.project_id))}` : ""].filter(Boolean).join("; ");
    const safe = title.replace(/[^\p{L}\p{N} ._-]+/gu, "").trim().replace(/\s+/g, "-").slice(0, 80) || `note-${d.id}`;
    notes.push({ legacyId: Number(d.id), name: `${safe}.md`, text, origin: clip(`Fortress v${appVersion} knowledge note${details ? ` (${details})` : ""}`, 2000) });
  }

  // what does not carry over
  const usedProjects = new Set(table("conversations").map((c) => Number(c.project_id)));
  const unusedProjects = [...projects.keys()].filter((id) => !usedProjects.has(id)).length;
  if (projects.size) report.push(`${plural(projects.size, "project")} became project labels on conversations; descriptions and statuses have no place yet${unusedProjects ? `, and ${plural(unusedProjects, "project")} with no conversations ${unusedProjects === 1 ? "was" : "were"} not carried over` : ""}.`);
  if (agentSettingsDropped) report.push(`${plural(agentSettingsDropped, "agent")} had a model, provider or temperature setting; agents are now personalities, so those settings were not carried over.`);
  if (unverified) report.push(`${plural(unverified, "inferred memory", "inferred memories")} had lost ${unverified === 1 ? "its" : "their"} source message, so ${unverified === 1 ? "it is" : "they are"} marked unverified and ${unverified === 1 ? "waits" : "wait"} for your review.`);
  if (orphanMessages) report.push(`${plural(orphanMessages, "message")} belonged to no conversation and ${orphanMessages === 1 ? "was" : "were"} skipped.`);
  if (data.provider_configs.length) report.push(`${plural(data.provider_configs.length, "provider")} ${data.provider_configs.length === 1 ? "is" : "are"} imported switched off${keyNames ? "; API key settings are not carried over (this version stores no keys)" : ""}.`);
  // settings that mean the same thing now; the rest no longer apply
  const SAME: Record<string, (v: unknown) => boolean> = { user_display_name: (v) => typeof v === "string" && v.length <= 100, reduce_motion: (v) => typeof v === "boolean" };
  let skipped = 0;
  for (const row of [...table("settings")].sort((a, b) => str(a.key).localeCompare(str(b.key)))) {
    let v: unknown;
    try {
      v = JSON.parse(str(row.value));
    } catch {
      v = undefined;
    }
    if (SAME[str(row.key)]?.(v)) data.settings.push({ key: str(row.key), value: v });
    else skipped++;
  }
  if (skipped) report.push(`${plural(skipped, "other setting")} from the old app ${skipped === 1 ? "was" : "were"} not carried over (the default provider, personality profile and context limit work differently now).`);
  if (notes.length) report.push(`${plural(notes.length, "knowledge note")} will be imported into the library collection "Imported from v${appVersion}".`);
  return { appVersion, data, notes, report };
}
