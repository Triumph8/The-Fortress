# Export bundle `.fortress` (normative)

Vectors: `conformance/export-import/`. Schemas: `json-schema/`.

## Layout

A zip archive (deflate) containing:

```
manifest.json
data/conversations.jsonl
data/messages.jsonl
data/memories.jsonl
data/provider_configs.jsonl
data/settings.jsonl
data/personalities.jsonl          (v2)
data/personality_versions.jsonl   (v2)
data/collections.jsonl            (v2)
data/documents.jsonl              (v2)
data/chunks.jsonl                 (v2)
data/source_notes.jsonl           (v2)
data/retrieval_events.jsonl       (v2)
data/conversation_settings.jsonl  (v2)
data/tool_grants.jsonl            (v3)
data/mcp_servers.jsonl            (v3)
data/progress_tracks.jsonl        (v4) progression-spec
data/progress_skills.jsonl        (v4)
data/progress_quests.jsonl        (v4)
data/progress_entries.jsonl       (v4)
originals/<document id>           (v2) original file bytes, unchanged
```

* Each `.jsonl` file has one JSON object per line, UTF-8, `\n` line endings, and may be empty.
* Rows are written in primary-key order (`id`, or `key` for settings).
* Booleans are JSON `true`/`false` (not 0/1). Missing optional values are `null`.
* **Not exported:** `audit_events`, `schema_migrations`, derived indexes (the keyword index is
  rebuilt automatically, embeddings by re-indexing), secrets of any kind.
* Primary keys: `id`; `key` for settings; `personality_id`+`version` for versions;
  `conversation_id` for conversation settings.
* **Version 1 bundles still import:** missing files are empty, and memory fields added in v2
  (`scope`, `conversation_id`, `agent_id`, `project`) take their defaults.
* **Older bundles still import:** a v1–v3 bundle has no progress files (they are empty), and
  `conversation_settings.progression` (added in v4) defaults to `false`. Progress records must
  refer to tracks, skills and quests that exist (in the bundle or already on the device); a skill
  named by a quest or entry must belong to its track.
* A bundle may hold only part of the data (e.g. one collection's export).

## manifest.json

```json
{ "format": "fortress-bundle", "format_version": 1, "app_version": "0.3.0",
  "created_at": "2026-12-13T09:30:00.000Z",
  "counts": { "conversations": 1, "messages": 2, "memories": 0, "provider_configs": 1, "settings": 3 } }
```

## Import

1. Read the manifest. Reject if `format` ≠ `fortress-bundle` or `format_version` is
   greater than supported (`unsupported-version`).
2. Parse and validate **every** row of every file against its schema before writing
   anything. Any failure → reject with the file, line and problem. **No data changes.**
3. Check references (`dangling-reference`), each against the bundle plus the database:
   message → conversation; memory → source message, conversation, agent; personality → base
   (a core personality); personality version → personality; every personality's active version
   exists; document → collection; chunk → document (and the chunk's collection must equal its
   document's); source note → document, chunk; conversation settings → conversation, agent;
   retrieval event → conversation, message. An `originals/` file must belong to a document.
4. Merge by primary key with the chosen strategy:
   * `skip` (default): existing rows are kept, new rows inserted
   * `replace`: existing rows are overwritten
5. All writes happen in one transaction. Return counts of inserted, replaced and skipped rows per table.

Settings are merged like rows (key = primary key). Provider configs are imported
**disabled** regardless of the bundle, so that importing a file can never switch on
a network connection.
