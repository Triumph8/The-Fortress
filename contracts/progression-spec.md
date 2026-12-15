# Progression (normative, D10, M6c)

An optional layer for tracking progress in anything the user chooses. The user is the protagonist;
the System is a guide the model plays in a System session. It assesses skills, proposes quests and
records progress. Experience (XP) and levels come from fixed formulas here, never from the model,
and nothing proposed counts until the user confirms it. Vectors: `conformance/progression/`.

## 1. Switching it on

* Setting `progression.enabled` (boolean, default `false`). While it is off: the Progress screen
  only explains the feature and offers the switch, no System session can start, and progression
  tools are never offered. Existing progression data is kept (and exported) until the user
  deletes it.
* Per conversation, `conversation_settings.progression` (boolean, default `false`) marks a
  **System session**. The user starts or ends it in the conversation. A conversation is in a
  System session only while both are true.
* In a System session the prompt gets the System block (§7) and the progression tools are offered
  (§6). Outside one, neither.
* No reminders or notifications.

## 2. Records

All have `id`, `created_at`, `updated_at` (ISO-8601 UTC).

**Track** (`progress_tracks`): an area of life. `name` (non-empty, unique among active tracks,
case-insensitive), `description`, `status` `active | archived`, `review_status`
`pending | confirmed | rejected`, `origin` `user_stated | proposed`.

**Skill** (`progress_skills`): something measurable within a track. `track_id`, `name` (non-empty,
unique within the track, case-insensitive), `description`, `status`, `review_status`, `origin`.

**Quest** (`progress_quests`): a goal. `track_id`, `skill_id` (nullable; must belong to the track),
`title` (non-empty), `criteria` (how to tell it is done; non-empty), `difficulty` integer 1–5,
`cadence` `once | daily | weekly`, `due_on` (local date `YYYY-MM-DD`, only for `once`, nullable),
`status` `active | completed | archived`, `review_status`, `origin`.

**Entry** (`progress_entries`): the log, and the only source of XP. `track_id`, `skill_id`
(nullable), `quest_id` (nullable), `kind` `assessment | completion | progress`, `note`, `xp`
integer ≥ 0, `level` (assessment only: the assessed level, ≥ 1), `period` (completion of a
daily or weekly quest: its period key, §4), `review_status`, `origin`, `conversation_id` and
`message_id` (nullable: where it was proposed), `reviewed_at`.

`origin = proposed` means the System proposed it: it starts `pending`. `user_stated` means the
user made it: it starts `confirmed`. Only `confirmed` records count anywhere (status, levels,
streaks, the System's view); `pending` ones wait in the Progress screen's review list; `rejected`
ones are kept only until the user clears them.

## 3. Experience and levels

* Quest XP: `questXp(difficulty)` = 10, 25, 50, 100, 200 for difficulty 1–5.
* A **completion** entry's `xp` is always `questXp` of its quest. A **progress** entry (without a
  quest) has `xp` 0–25. An **assessment** entry has `xp = levelXp(level)`.
* `levelXp(L) = 50 × L × (L − 1)`: level 1 at 0, 2 at 100, 3 at 300, 4 at 600, 5 at 1,000,
  10 at 4,500. `levelFor(xp)` is the largest L with `levelXp(L) ≤ xp`. Progress within a level:
  `xp − levelXp(L)` of `levelXp(L + 1) − levelXp(L)`.
* **Skill XP** = baseline + earned. Baseline = `xp` of the skill's latest confirmed assessment
  (by `created_at`, then `id`), or 0. Earned = sum of `xp` of the skill's confirmed completion and
  progress entries created after that assessment (all of them if there is none).
* **Track XP** = sum of its active skills' XP plus its confirmed entries with no skill.
  **Overall level** = `levelFor` of the sum of active tracks' XP.

## 4. Periods, streaks, missed quests

The app gives core the user's local date (`today`, `YYYY-MM-DD`); core never guesses a time zone.

* Period key: `daily` → the local date; `weekly` → ISO week `YYYY-Www` of the local date; `once` →
  `null`.
* A quest can have at most one confirmed or pending completion per period (`once`: one ever).
* A confirmed completion of a `once` quest makes it `completed`.
* **Streak** (daily and weekly quests): the number of consecutive periods with a confirmed
  completion, counting back from the current period if it has one, otherwise from the previous
  one. A gap resets it to 0. Nothing else happens: no XP is ever taken away.
* A `once` quest whose `due_on` is before `today` and has no confirmed completion is shown as
  **missed** (derived, not stored). It stays active until the user archives or re-dates it.
* **Due** (shown first): active daily or weekly quests with no completion in the current period,
  and `once` quests due today or earlier.

## 5. Operations

| Operation | Result |
|---|---|
| `addTrack(name, description)` / `addSkill(track, name, description, level?)` / `addQuest(…)` | user-made: `user_stated`, `confirmed`. `addSkill` with `level` also adds a confirmed assessment. |
| `propose*` (the same, by the System) | `proposed`, `pending`. A proposed skill or quest may name a track or skill that is itself pending; accepting it accepts those too. |
| `logProgress(track, skill?, note, xp)` | user-made progress entry, confirmed. |
| `complete(quest, note, today)` | user taps Done: a confirmed completion with `questXp`. |
| `proposeCompletion(quest, note, today)` / `proposeProgress(…)` / `proposeAssessment(skill, level, note)` | pending entry. |
| `confirm(id)` / `reject(id)` | any pending record. `confirm` also confirms the pending track, skill or quest it depends on; `reject` also rejects the pending records that depend on it. |
| `edit(id, fields)` | user edits any record; a pending one becomes `user_stated` and `confirmed`. `xp` of a completion cannot be edited (formula), of a progress entry only within 0–25. |
| `archive(id)` / `restore(id)` / `delete(id)` | deleting a track deletes its skills, quests and entries; deleting a skill deletes its entries (its XP goes with it); deleting a quest keeps its entries with the link cleared. |
| `clearRejected()` | deletes rejected records. |

Error codes: `empty-name`, `duplicate-name`, `not-found`, `not-pending`, `invalid-difficulty`,
`invalid-cadence`, `invalid-xp`, `invalid-level`, `invalid-date`, `already-completed`,
`skill-not-in-track`, `not-active`.

## 6. Tools (tools-spec §7)

Offered only in a System session. Writes create pending proposals; the user still reviews them.

| Name | Risk | What it does |
|---|---|---|
| `progress_status` | read | The confirmed tracks, skills (level, XP, progress to next), active quests (cadence, difficulty, streak, due or missed) and the last 10 entries, with ids. |
| `propose_track` | write-local | `{ name, description }` → pending track. |
| `propose_assessment` | write-local | `{ track, skill, level, evidence }` → pending skill if new, pending assessment. |
| `propose_quest` | write-local | `{ track, skill?, title, criteria, difficulty, cadence, due_on? }` → pending quest. |
| `log_progress` | write-local | `{ quest_id?, track?, skill?, note, xp? }` → pending completion (with `quest_id`; XP by formula, `xp` ignored) or progress entry (0–25). |

`track` and `skill` are names (matched case-insensitively to existing records, or proposed new).
Results say what was proposed and that it waits for the user's review.

## 7. The System block (prompt-spec part 4a)

In a System session, after the agent instructions, the system text gets:

```
System session. You are the System: a guide that treats the user as the protagonist of their own
progress. Work with them: assess skills honestly from what they tell you, propose specific,
measurable and safe quests that stretch them a little, and record progress. Use the progress tools;
everything you propose waits for the user's confirmation, and XP comes from fixed rules, not from
you. There are no penalties. You are a role the app plays, not a conscious being. On health,
money or legal matters, coach habits and learning and suggest a professional where it matters;
do not give medical, investment or legal advice.

Current status:
<status lines>
```

Status lines: `Overall level N.` then per active track `- <track> (level N): <skill> level N, …`,
then `Due: <quest title> (<cadence>), …` (at most 10 quests), or `No tracks yet.` It is included
if it fits, like the agent instructions; `report.dropped.progression` says when it did not.

## 8. Export

Bundle files `data/progress_tracks.jsonl`, `progress_skills.jsonl`, `progress_quests.jsonl`,
`progress_entries.jsonl` (bundle format v4). References checked on import: skill → track;
quest → track, skill; entry → track, skill, quest, conversation, message. Older bundles import
with none.
