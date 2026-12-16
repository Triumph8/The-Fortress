/* Acceptance tests 4, 6 (store side), 7, 8, 9 — real SQLite (wasm) in Node. */
import { buildBundle, MemoryService, parseBundle } from "@fortress/core";
import { describe, expect, it } from "vitest";
import { BundleReadError, migrate, unzipBundle, zipBundle } from "../src/index.ts";
import { collect, freshStore, handle, ids, scripted, service, testClock } from "./helpers.ts";

const never = { aborted: false, addEventListener() {}, removeEventListener() {} };

describe("migrations (acceptance 4)", () => {
  it("apply to an empty database and are idempotent", async () => {
    const { driver } = await freshStore();
    await migrate(driver, "2026-12-13T11:00:00.000Z");
    await migrate(driver, "2026-12-13T12:00:00.000Z");
    const versions = await driver.query("SELECT version, applied_at FROM schema_migrations");
    expect(versions).toEqual([{ version: 1, applied_at: "2026-12-13T10:00:00.000Z" }, { version: 2, applied_at: "2026-12-13T10:00:00.000Z" },
      { version: 3, applied_at: "2026-12-13T10:00:00.000Z" }, { version: 4, applied_at: "2026-12-13T10:00:00.000Z" }]);
    const tables = (await driver.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'chunks_fts_%' ORDER BY name")).map((r) => r.name);
    expect(tables).toEqual(["audit_events", "chunk_embeddings", "chunks", "chunks_fts", "collections", "conversation_settings", "conversations",
      "document_files", "documents", "mcp_servers", "memories", "messages", "personalities", "personality_versions", "progress_entries",
      "progress_quests", "progress_skills", "progress_tracks", "provider_configs", "retrieval_events", "schema_migrations", "settings", "source_notes", "tool_grants"]);
  });

  it("enforces the schema's constraints", async () => {
    const { driver } = await freshStore();
    await expect(driver.batch([{ sql: "INSERT INTO memories (id, content, origin, review_status, created_at, updated_at) VALUES ('x', 'c', 'guessed', 'pending', 't', 't')" }])).rejects.toThrow(/CHECK/);
    await expect(driver.batch([{ sql: "INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES ('m', 'nope', 'user', 'c', 't')" }])).rejects.toThrow(/FOREIGN KEY/);
  });

  it("a failed batch changes nothing", async () => {
    const { driver } = await freshStore();
    await expect(driver.batch([
      { sql: "INSERT INTO settings (key, value) VALUES ('user_display_name', '\"A\"')" },
      { sql: "INSERT INTO settings (key, value) VALUES ('user_display_name', '\"B\"')" }, // PK conflict
    ])).rejects.toThrow();
    expect(await driver.query("SELECT * FROM settings")).toEqual([]);
  });
});

async function populated() {
  const s = await service([handle(scripted("mock"))]);
  const c = await s.svc.create();
  await collect(s.svc.send(c.id, "Hello there", never));
  const [userMsg] = await s.store.listMessages(c.id);
  const mem = new MemoryService(s.store, s.clock, ids(s.clock));
  await mem.addStated("I prefer metric units", "preferences");
  await mem.proposeInferred("Likes greetings", { messageId: userMsg!.id }, 0.6);
  await s.store.setSetting("user_display_name", "Kal");
  await s.store.setSetting("network.local_network.enabled", true);
  return { ...s, conversation: c };
}

describe("export and import (acceptance 7, 8)", () => {
  it("export → wipe → import restores identical records", async () => {
    const { store, svc } = await populated();
    const c2 = await svc.create("Second");
    await collect(svc.send(c2.id, "More", never));
    const before = await store.exportData();
    expect(before.conversations).toHaveLength(2);
    expect(before.messages).toHaveLength(4);
    expect(before.memories).toHaveLength(2);

    const bytes = zipBundle(buildBundle(before, "0.3.0", "2026-12-13T12:00:00.000Z"));
    await store.wipe();
    expect((await store.exportData()).messages).toEqual([]);

    const parsed = parseBundle(unzipBundle(bytes));
    if (!parsed.ok) throw new Error(parsed.error.message);
    const counts = await store.importData(parsed.data, "skip");
    expect(counts.messages).toEqual({ inserted: 4, replaced: 0, skipped: 0 });

    const after = await store.exportData();
    expect(after.conversations).toEqual(before.conversations);
    expect(after.messages).toEqual(before.messages);
    expect(after.memories).toEqual(before.memories);
    expect(after.settings).toEqual(before.settings);
    // provider configs come back, but switched off
    expect(after.provider_configs).toEqual(before.provider_configs.map((p) => ({ ...p, enabled: false })));
  });

  it("skip keeps existing rows; replace overwrites them", async () => {
    const { store, conversation } = await populated();
    const data = await store.exportData();
    const edited = { ...data, conversations: data.conversations.map((c) => ({ ...c, title: "Changed" })) };
    expect((await store.importData(edited, "skip")).conversations).toEqual({ inserted: 0, replaced: 0, skipped: 1 });
    expect((await store.getConversation(conversation.id))!.title).toBe("Hello there");
    expect((await store.importData(edited, "replace")).conversations).toEqual({ inserted: 0, replaced: 1, skipped: 0 });
    expect((await store.getConversation(conversation.id))!.title).toBe("Changed");
    // replacing a conversation must not cascade-delete its messages
    expect(await store.listMessages(conversation.id)).toHaveLength(2);
  });

  it("an invalid bundle is rejected and nothing changes", async () => {
    const { store } = await populated();
    const before = await store.exportData();
    const files = buildBundle(before, "0.3.0", "2026-12-13T12:00:00.000Z");
    files["data/messages.jsonl"] = (files["data/messages.jsonl"] as string).replace('"role":"user"', '"role":"robot"');
    const parsed = parseBundle(files, await store.knownIds());
    expect(parsed.ok).toBe(false);
    expect(await store.exportData()).toEqual(before);
  });

  it("a file that is not an export says what it is and where documents go (T12)", () => {
    const msg = (bytes: Uint8Array) => {
      try {
        unzipBundle(bytes);
      } catch (e) {
        expect(e).toBeInstanceOf(BundleReadError);
        return (e as Error).message;
      }
      throw new Error("no error");
    };
    expect(msg(new TextEncoder().encode("hello"))).toMatch(/^This is not a Fortress export \(\.fortress\) file\. Only files made with Settings → Your data → Export/);
    expect(msg(new Uint8Array())).toMatch(/it is empty \(0 bytes\)/);
    expect(msg(new TextEncoder().encode("%PDF-1.7\n…"))).toMatch(/it is a PDF\. To add documents.*Library → Import documents/);
    expect(msg(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toMatch(/it is an image\./);
    expect(msg(new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode("ftypheic"), 0, 0]))).toMatch(/it is an image\./);
    expect(msg(zipBundle({ "word/document.xml": "<w:document/>", "[Content_Types].xml": "<Types/>" }))).toMatch(/it is a Word document\./);
    expect(msg(zipBundle({ "notes.txt": "hi" }))).toMatch(/Only files made with Settings/);
  });

  it("exports contain no audit events or secrets", async () => {
    const { store } = await populated();
    await store.appendAudit({ id: "0193c0de-0000-7000-8000-000000000001", at: "2026-12-13T10:00:00.000Z", kind: "egress", detail: { url: "http://x" } });
    const files = buildBundle(await store.exportData(), "0.3.0", "2026-12-13T12:00:00.000Z");
    expect(Object.keys(files).sort()).toEqual(["data/chunks.jsonl", "data/collections.jsonl", "data/conversation_settings.jsonl",
      "data/conversations.jsonl", "data/documents.jsonl", "data/mcp_servers.jsonl", "data/memories.jsonl", "data/messages.jsonl", "data/personalities.jsonl",
      "data/personality_versions.jsonl", "data/progress_entries.jsonl", "data/progress_quests.jsonl",
      "data/progress_skills.jsonl", "data/progress_tracks.jsonl", "data/provider_configs.jsonl", "data/retrieval_events.jsonl", "data/settings.jsonl",
      "data/source_notes.jsonl", "data/tool_grants.jsonl", "manifest.json"]);
    expect(Object.values(files).join("")).not.toMatch(/audit|api_key|apiKey/i);
  });
});

describe("deletion (acceptance 9)", () => {
  it("deleting a conversation removes its messages from storage and from exports", async () => {
    const { store, conversation } = await populated();
    await store.deleteConversation(conversation.id);
    const data = await store.exportData();
    expect(data.conversations).toEqual([]);
    expect(data.messages).toEqual([]);
    // the inferred memory survives, but its source link is cleared by the schema
    expect(data.memories.find((m) => m.origin === "inferred")!.source_message_id).toBeNull();
  });

  it("forgetting a memory deletes it", async () => {
    const s = await service();
    const mem = new MemoryService(s.store, s.clock, ids(s.clock));
    const m = await mem.addStated("Temporary fact");
    await mem.forget(m.id);
    expect(await s.store.listMemories()).toEqual([]);
  });
});

describe("settings", () => {
  it("are validated before they are stored", async () => {
    const { store } = await freshStore();
    await expect(store.setSetting("network.internet.enabled", "yes")).rejects.toThrow();
    await expect(store.setSetting("unknown.key", true)).rejects.toThrow();
    await store.setSetting("network.internet.enabled", true);
    expect(await store.getSettings()).toEqual({ "network.internet.enabled": true });
  });
});

describe("ordering", () => {
  it("lists conversations by most recent activity and messages in order", async () => {
    const s = await service([handle(scripted("mock"))]);
    const a = await s.svc.create("A");
    const b = await s.svc.create("B");
    await collect(s.svc.send(a.id, "bump", never));
    expect((await s.store.listConversations()).map((c) => c.title)).toEqual(["A", "B"]);
    expect((await s.store.listMessages(a.id)).map((m) => m.role)).toEqual(["user", "assistant"]);
    void b;
    void testClock;
  });
});
