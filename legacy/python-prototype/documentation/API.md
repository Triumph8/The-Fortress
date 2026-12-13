# API reference

Base URL: `http://127.0.0.1:8700/api`. Interactive docs: `/api/docs`.
All bodies are JSON. `PATCH` endpoints accept any subset of fields.

## Health
| Method | Path | Notes |
|---|---|---|
| GET | `/health` | `{status, app, version, database:{ok, schema_version}, ai_provider:{configured, name}}`. Makes no network calls. |

## Conversations
| Method | Path | Notes |
|---|---|---|
| GET | `/conversations?archived=false` | Newest first |
| POST | `/conversations` | `{title?, project_id?, agent_id?}` |
| GET / PATCH / DELETE | `/conversations/{id}` | PATCH: `title, project_id, agent_id, archived` |
| GET | `/conversations/{id}/messages` | Oldest first |
| POST | `/conversations/{id}/messages` | `{content}` → `{user_message, assistant_message \| null, notice \| null}`. Waits for the whole reply. |
| POST | `/conversations/{id}/messages/stream` | `{content}` → server-sent events (see below). Used by the interface. |
| GET | `/conversations/{id}/export?format=md\|json` | Download the conversation (default Markdown) |

### Streaming events
Each event is `event: <name>` plus `data: <json>`, in this order:

| Event | Data | When |
|---|---|---|
| `user` | the saved user message | always first |
| `meta` | `{provider, model}` | a provider is answering |
| `delta` | `{text}` | each piece of the reply |
| `notice` | `{message}` | no provider, provider unreachable, or failure part-way (partial text is kept) |
| `done` | `{assistant_message \| null}` | always last |

If the client disconnects (the Stop button), the server saves whatever text has
arrived and closes its connection to the model server so it stops generating.

## Search
| Method | Path | Notes |
|---|---|---|
| GET | `/search?q=…&limit=50` | Conversations whose title or messages contain `q` (case-insensitive, 2+ characters). Each result: `{conversation_id, title, updated_at, archived, match_count, matches:[{message_id, role, snippet, created_at}]}` (up to 3 matches). |

## Backups and export
| Method | Path | Notes |
|---|---|---|
| GET | `/backups` | `[{name, size, created_at}]`, newest first |
| POST | `/backups` | Make a consistent copy of the database now → `{name, size, folder}` |
| GET | `/backups/{name}` | Download a backup |
| DELETE | `/backups/{name}` | Delete a backup |
| GET | `/export` | Every table as one JSON file (no secrets are stored, so none are exported) |

## Projects
| Method | Path | Notes |
|---|---|---|
| GET | `/projects?status=` | Includes `conversation_count`, `document_count` |
| POST | `/projects` | `{name, description?, status?}` |
| GET / PATCH / DELETE | `/projects/{id}` | Delete unlinks conversations and documents |

## Knowledge
| Method | Path | Notes |
|---|---|---|
| GET | `/knowledge?q=&project_id=` | Searches title, content and tags |
| POST | `/knowledge` | `{title, content?, source?, doc_type?, tags?, project_id?}` |
| GET / PATCH / DELETE | `/knowledge/{id}` | |

## Memories
| Method | Path | Notes |
|---|---|---|
| GET | `/memories?source_type=explicit\|inferred&status=active\|pending_review\|archived` | |
| POST | `/memories` | `{content, category?}`. Always creates an **explicit**, active memory |
| POST | `/memories/inferred` | `{content, source_message_id, confidence, category?}`. Always `pending_review` |
| PATCH | `/memories/{id}` | `{content?, category?}` |
| POST | `/memories/{id}/confirm` | Makes it active. Keeps `source_type` |
| POST | `/memories/{id}/archive` | |
| DELETE | `/memories/{id}` | |

## Agents
| Method | Path | Notes |
|---|---|---|
| GET | `/agents` | |
| POST | `/agents` | `{name, description?, system_prompt?, provider_id?, model?, temperature?, enabled?}`. Names must be unique |
| GET / PATCH / DELETE | `/agents/{id}` | |

## AI providers
| Method | Path | Notes |
|---|---|---|
| GET | `/providers/kinds` | Available provider types and their default URLs |
| GET | `/providers` | |
| POST | `/providers` | `{name, kind, base_url, api_key_env?, default_model?, enabled?}` |
| PATCH / DELETE | `/providers/{id}` | Deleting the active provider clears `active_provider_id` |
| POST | `/providers/{id}/test` | Contacts the server → `{ok, models[], error?}` |

## Settings
| Method | Path | Notes |
|---|---|---|
| GET | `/settings` | All settings |
| GET | `/settings/personalities` | Available personality profiles |
| PUT | `/settings/{key}` | `{value}`. Keys: `user_display_name` (str), `active_provider_id` (int\|null), `personality` (str), `context_message_limit` (1–200), `reduce_motion` (bool) |

## Errors
`404` means not found. `409` means a name conflict. `422` means validation failed: `detail` is a
string or a list of pydantic errors.
