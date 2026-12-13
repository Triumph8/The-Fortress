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
```

* Each `.jsonl` file has one JSON object per line, UTF-8, `\n` line endings, and may be empty.
* Rows are written in primary-key order (`id`, or `key` for settings).
* Booleans are JSON `true`/`false` (not 0/1). Missing optional values are `null`.
* **Not exported:** `audit_events`, `schema_migrations`, derived indexes, secrets of any
  kind. Phase 4 adds `documents/` with original files.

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
   every message's `conversation_id`, and every memory's non-null `source_message_id`.
4. Merge by primary key with the chosen strategy:
   * `skip` (default): existing rows are kept, new rows inserted
   * `replace`: existing rows are overwritten
5. All writes happen in one transaction. Return counts of inserted, replaced and skipped rows per table.

Settings are merged like rows (key = primary key). Provider configs are imported
**disabled** regardless of the bundle, so that importing a file can never switch on
a network connection.
