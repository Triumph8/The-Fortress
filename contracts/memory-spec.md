# Memory rules (normative)

Vectors: `conformance/memory-rules/`.

## Fields

`origin` ∈ `user_stated | imported | inferred | unverified`
`review_status` ∈ `pending | confirmed | rejected`
`status` ∈ `active | archived`

## Operations

| Operation | Precondition | Result |
|---|---|---|
| `addStated(content, category?)` | `content.trim()` non-empty | origin `user_stated`, review `confirmed`, status `active`, reviewed_at = now |
| `proposeInferred(content, source, confidence?)` | content non-empty; `source` has `messageId` or `documentId` that exists; confidence absent or 0–1 | origin `inferred`, review `pending`, status `active` |
| `addImported(content, documentId)` | content non-empty, document exists | origin `imported`, review `confirmed`, status `active` |
| `addUnverified(content, source?)` | content non-empty | origin `unverified`, review `pending`, status `active` |
| `confirm(id)` | review is `pending` | review `confirmed`, reviewed_at = now. **Origin is unchanged.** |
| `reject(id)` | review is `pending` | review `rejected`, reviewed_at = now |
| `archive(id)` / `restore(id)` | any | status `archived` / `active` |
| `edit(id, content)` | content non-empty | content replaced; if origin was `inferred` or `unverified` it becomes `user_stated` and `confirmed` (the user has now stated it) |
| `forget(id)` | any | row deleted |

Errors are reported with these codes: `empty-content`, `source-required`,
`source-not-found`, `invalid-confidence`, `not-pending`, `not-found`.

## Which memories reach the model

`contextMemories` = memories with `status = active` **and** `review_status = confirmed`
and origin `user_stated`, `inferred` or `imported`. `unverified` never reaches the model.

Order: `user_stated` first, then `imported`, then `inferred`; within each, newest
`updated_at` first; ties broken by `id` ascending.

Labels in the prompt: `user_stated` → "stated by user"; `imported` → "from imported
material"; `inferred` → "inferred, confirmed by user".
