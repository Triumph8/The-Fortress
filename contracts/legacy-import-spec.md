# Importing a Fortress v0.1/v0.2 export

The Python app (frozen under `legacy/python-prototype`) exported everything as one JSON file
(`GET /api/export`): `{"app": "The Fortress", "version": "0.2.0", "exported_at": …, "tables": {…}}`
with the tables `projects`, `conversations`, `messages`, `memories`, `knowledge_documents`,
`agents`, `ai_providers` and `settings`. `convertLegacyExport` in `packages/core/src/legacy.ts`
turns it into bundle rows, which then go through `parseBundle` and the normal import, like any
`.fortress` file. Nothing is dropped silently: whatever does not carry over is listed in the
conversion report shown before importing.

## IDs

Old rows have integer IDs. Each new ID is a UUIDv7 whose time is the row's `created_at` and
whose remaining bits are a hash of `table:id:created_at` (`legacyRowId`). The same export
always converts to the same IDs, so importing it twice with *Keep mine* adds nothing.

## Mapping

| Old | New |
|---|---|
| conversation | conversation (title clipped to 500, `archived`, times in UTC with ms) |
| conversation `project_id` | conversation settings `project` = the project's name |
| conversation `agent_id` | conversation settings `agent_id` = the converted agent |
| message (`user`/`assistant`/`system`) | message, `status: complete`, `model_id` = old `model` or null, `provider_id` null |
| memory `explicit` | origin `user_stated`, review `confirmed` |
| memory `inferred`, status `active` with its source | origin `inferred`, review `confirmed`, source message kept |
| memory `inferred`, status `pending_review` with its source | origin `inferred`, review `pending` |
| memory `inferred` whose source message is gone | origin `unverified`, review `pending` (never reaches the model until the user confirms it by editing) |
| memory status `archived` | status `archived` |
| every memory | scope `long_term` |
| agent | agent personality inheriting the default core personality; `identity` = system prompt (or the description if there is no prompt); the description, if both exist, becomes the preference "Purpose: …" |
| provider (`lmstudio`, `openai_compatible`, `external`) | `openai-compatible` provider, **switched off**, endpoint = base URL, `default_model` kept |
| setting `user_display_name`, `reduce_motion` | the same setting |
| knowledge document | a Markdown file (front matter: title, date) imported through the library into the collection "Imported from v*version*", origin describing type, tags, source and project |

## Not carried over (reported)

* Project descriptions and statuses; projects used by no conversation.
* Agents' model, provider and temperature (agents are now personalities).
* The names of API-key environment variables (this version stores no keys).
* The other settings (`active_provider_id`, `personality`, `context_message_limit`), which
  work differently now.
* Messages whose conversation is missing.

## Errors

A file that is not JSON, is JSON without `"app": "The Fortress"` and `tables`, or has a
malformed table, is refused with a message and nothing changes.

The test fixture `packages/core/test/fixtures/legacy-v0.2.0-export.json` was produced by the
real v0.2.0 app through its own HTTP API, not written by hand.
