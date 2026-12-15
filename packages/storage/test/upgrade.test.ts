/* Upgrading a v0.3 database (migration 1 only, with data) to the current schema. */
import { DEFAULT_PERSONALITY_ID, PersonalityService, KnowledgeService } from "@fortress/core";
import { describe, expect, it } from "vitest";
import { createExtractor } from "../../ingest/src/index.ts";
import { migrate, MIGRATIONS, SqliteStore } from "../src/index.ts";
import { openTestDriver } from "./engines.ts";
import { ids, testClock } from "./helpers.ts";

const AT = "2026-12-01T09:00:00.000Z";
const C = "0193c0de-0000-7000-8000-000000000001";
const M = "0193c0de-0000-7000-8000-000000000002";

describe("upgrade from v0.3", () => {
  it("keeps every conversation, message and memory, and gives old memories the long-term scope", async () => {
    const driver = await openTestDriver();
    await driver.batch([
      { sql: "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)" },
      { sql: MIGRATIONS[0]!.sql },
      { sql: "INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?)", params: [AT] },
      { sql: "INSERT INTO conversations (id, title, created_at, updated_at) VALUES (?, 'Old plans', ?, ?)", params: [C, AT, AT] },
      { sql: "INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, 'user', 'Remember the cabin', ?)", params: [M, C, AT] },
      { sql: "INSERT INTO memories (id, content, origin, review_status, source_message_id, created_at, updated_at) VALUES ('0193c0de-0000-7000-8000-000000000003', 'Prefers tea', 'user_stated', 'confirmed', ?, ?, ?)", params: [M, AT, AT] },
    ]);

    expect(await migrate(driver, "2026-12-13T10:00:00.000Z")).toBe(MIGRATIONS.at(-1)!.version);
    expect(await migrate(driver, "2026-12-13T10:00:01.000Z")).toBe(MIGRATIONS.at(-1)!.version); // idempotent
    expect((await driver.query("SELECT version FROM schema_migrations ORDER BY version")).map((r) => r.version)).toEqual(MIGRATIONS.map((m) => m.version));

    const store = new SqliteStore(driver);
    expect((await store.listConversations()).map((c) => c.title)).toEqual(["Old plans"]);
    expect((await store.listMessages(C)).map((m) => m.content)).toEqual(["Remember the cabin"]);
    const [memory] = await store.listMemories();
    expect(memory).toMatchObject({ content: "Prefers tea", scope: "long_term", conversation_id: null, agent_id: null, project: "" });

    // new features work on the upgraded database
    const clock = testClock();
    await new PersonalityService(store, clock, ids(clock)).ensureDefault();
    expect((await store.getPersonality(DEFAULT_PERSONALITY_ID))?.kind).toBe("core");
    await store.putConversationSettings({ conversation_id: C, agent_id: null, project: "Cabin", knowledge_mode: "all", collection_ids: [], progression: false });
    expect((await store.getConversationSettings(C)).project).toBe("Cabin");
    const knowledge = new KnowledgeService({
      repo: store, clock, ids: ids(clock), extract: createExtractor(), hash: async () => "x".repeat(64),
      embeddings: async () => ({ available: false, reason: "none" }), audit: () => {},
    });
    await knowledge.ensureInitialCollections();
    expect(await store.listCollections()).toHaveLength(10);
  });
});
