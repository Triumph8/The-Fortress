-- 0004: progression (contracts/progression-spec.md, decision D10, M6c).
-- Never edit this file after release; add 0005 instead.

-- A System session is a per-conversation choice; it also needs the setting progression.enabled.
ALTER TABLE conversation_settings ADD COLUMN progression INTEGER NOT NULL DEFAULT 0 CHECK (progression IN (0, 1));

-- origin: user_stated (the user made it, confirmed) | proposed (the System proposed it, pending)
CREATE TABLE progress_tracks (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  review_status TEXT NOT NULL CHECK (review_status IN ('pending', 'confirmed', 'rejected')),
  origin        TEXT NOT NULL CHECK (origin IN ('user_stated', 'proposed')),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE progress_skills (
  id            TEXT PRIMARY KEY,
  track_id      TEXT NOT NULL REFERENCES progress_tracks(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  review_status TEXT NOT NULL CHECK (review_status IN ('pending', 'confirmed', 'rejected')),
  origin        TEXT NOT NULL CHECK (origin IN ('user_stated', 'proposed')),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX idx_progress_skills_track ON progress_skills(track_id);

CREATE TABLE progress_quests (
  id            TEXT PRIMARY KEY,
  track_id      TEXT NOT NULL REFERENCES progress_tracks(id) ON DELETE CASCADE,
  skill_id      TEXT REFERENCES progress_skills(id) ON DELETE SET NULL,
  title         TEXT NOT NULL,
  criteria      TEXT NOT NULL,
  difficulty    INTEGER NOT NULL CHECK (difficulty BETWEEN 1 AND 5),
  cadence       TEXT NOT NULL CHECK (cadence IN ('once', 'daily', 'weekly')),
  due_on        TEXT,                       -- local date YYYY-MM-DD, once quests only
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'archived')),
  review_status TEXT NOT NULL CHECK (review_status IN ('pending', 'confirmed', 'rejected')),
  origin        TEXT NOT NULL CHECK (origin IN ('user_stated', 'proposed')),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX idx_progress_quests_track ON progress_quests(track_id);

-- The log, and the only source of XP. XP follows fixed formulas (progression-spec §3).
CREATE TABLE progress_entries (
  id              TEXT PRIMARY KEY,
  track_id        TEXT NOT NULL REFERENCES progress_tracks(id) ON DELETE CASCADE,
  skill_id        TEXT REFERENCES progress_skills(id) ON DELETE CASCADE,
  quest_id        TEXT REFERENCES progress_quests(id) ON DELETE SET NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('assessment', 'completion', 'progress')),
  note            TEXT NOT NULL DEFAULT '',
  xp              INTEGER NOT NULL CHECK (xp >= 0),
  level           INTEGER CHECK (level IS NULL OR level >= 1),
  period          TEXT,
  review_status   TEXT NOT NULL CHECK (review_status IN ('pending', 'confirmed', 'rejected')),
  origin          TEXT NOT NULL CHECK (origin IN ('user_stated', 'proposed')),
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  message_id      TEXT REFERENCES messages(id) ON DELETE SET NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  reviewed_at     TEXT
);
CREATE INDEX idx_progress_entries_track ON progress_entries(track_id, created_at);
