-- 0002: personality, knowledge library, memory scopes.
-- Never edit this file after release; add 0003 instead.

-- ------------------------------------------------------------ personality
-- Personalities are data, independent of any model provider. Every save is a new,
-- immutable version; the active version is a pointer. Agents inherit a core personality.
CREATE TABLE personalities (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('core', 'agent')),
  base_id        TEXT REFERENCES personalities(id) ON DELETE RESTRICT,
  active_version INTEGER NOT NULL CHECK (active_version >= 1),
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  CHECK ((kind = 'core' AND base_id IS NULL) OR (kind = 'agent' AND base_id IS NOT NULL))
);

CREATE TABLE personality_versions (
  personality_id TEXT NOT NULL REFERENCES personalities(id) ON DELETE CASCADE,
  version        INTEGER NOT NULL CHECK (version >= 1),
  document       TEXT NOT NULL,              -- JSON: contracts/json-schema/personality-document.schema.json
  note           TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL,
  PRIMARY KEY (personality_id, version)
);

-- ------------------------------------------------------------ knowledge
CREATE TABLE collections (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE documents (
  id                    TEXT PRIMARY KEY,
  collection_id         TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  original_filename     TEXT NOT NULL,
  title                 TEXT NOT NULL,
  title_source          TEXT NOT NULL CHECK (title_source IN ('detected', 'filename', 'user')),
  author                TEXT NOT NULL DEFAULT '',
  author_source         TEXT NOT NULL DEFAULT 'none' CHECK (author_source IN ('detected', 'user', 'none')),
  origin                TEXT NOT NULL DEFAULT '',   -- where it came from (URL, shelf, person)
  usage_notes           TEXT NOT NULL DEFAULT '',   -- copyright or usage notes
  format                TEXT NOT NULL CHECK (format IN ('txt', 'markdown', 'html', 'docx', 'epub', 'pdf', 'image')),
  media_type            TEXT NOT NULL DEFAULT '',
  size_bytes            INTEGER NOT NULL CHECK (size_bytes >= 0),
  sha256                TEXT NOT NULL,              -- of the original bytes
  content_sha256        TEXT NOT NULL DEFAULT '',   -- of the normalised extracted text
  status                TEXT NOT NULL CHECK (status IN ('indexed', 'partial', 'failed', 'needs_ocr')),
  extraction_confidence REAL CHECK (extraction_confidence IS NULL OR (extraction_confidence >= 0 AND extraction_confidence <= 1)),
  page_count            INTEGER,
  problems              TEXT NOT NULL DEFAULT '[]', -- JSON [{level, message}]
  imported_at           TEXT NOT NULL,
  source_updated_at     TEXT,
  updated_at            TEXT NOT NULL
);
CREATE INDEX idx_documents_collection ON documents(collection_id);
CREATE INDEX idx_documents_sha ON documents(sha256);

-- The original file, kept so documents can be re-processed (OCR later, better extractors).
CREATE TABLE document_files (
  document_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  bytes       BLOB NOT NULL
);

CREATE TABLE chunks (
  id            TEXT PRIMARY KEY,
  document_id   TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  collection_id TEXT NOT NULL,                      -- copied from the document, for filtering
  ordinal       INTEGER NOT NULL CHECK (ordinal >= 0),
  text          TEXT NOT NULL,
  heading       TEXT NOT NULL DEFAULT '',
  page_start    INTEGER,
  page_end      INTEGER,
  UNIQUE (document_id, ordinal)
);
CREATE INDEX idx_chunks_collection ON chunks(collection_id);

-- Keyword index. Kept in step with chunks by triggers, so deleting a document
-- (which cascades to its chunks) also removes its index entries.
CREATE VIRTUAL TABLE chunks_fts USING fts5(
  text, heading,
  content = 'chunks', content_rowid = 'rowid',
  tokenize = 'unicode61 remove_diacritics 2'
);
CREATE TRIGGER chunks_ai AFTER INSERT ON chunks BEGIN
  INSERT INTO chunks_fts(rowid, text, heading) VALUES (new.rowid, new.text, new.heading);
END;
CREATE TRIGGER chunks_ad AFTER DELETE ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, text, heading) VALUES ('delete', old.rowid, old.text, old.heading);
END;
CREATE TRIGGER chunks_au AFTER UPDATE ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, text, heading) VALUES ('delete', old.rowid, old.text, old.heading);
  INSERT INTO chunks_fts(rowid, text, heading) VALUES (new.rowid, new.text, new.heading);
END;

-- Semantic index: one vector per chunk per embedding model. Rebuilt, never exported.
CREATE TABLE chunk_embeddings (
  chunk_id  TEXT NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  model_key TEXT NOT NULL,
  dims      INTEGER NOT NULL CHECK (dims > 0),
  vector    BLOB NOT NULL,                        -- float32, little-endian
  PRIMARY KEY (chunk_id, model_key)
);

-- Notes about a source, each labelled by what it is.
CREATE TABLE source_notes (
  id          TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  chunk_id    TEXT REFERENCES chunks(id) ON DELETE SET NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('quotation', 'summary', 'interpretation', 'inference')),
  author      TEXT NOT NULL CHECK (author IN ('user', 'ai')),
  text        TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_source_notes_document ON source_notes(document_id);

-- Every retrieval, with what was found: relevance tracking and citations.
CREATE TABLE retrieval_events (
  id              TEXT PRIMARY KEY,
  at              TEXT NOT NULL,
  query           TEXT NOT NULL,
  mode            TEXT NOT NULL CHECK (mode IN ('keyword', 'hybrid')),
  collection_ids  TEXT NOT NULL DEFAULT '[]',     -- JSON; [] = all collections
  conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE,
  message_id      TEXT REFERENCES messages(id) ON DELETE CASCADE,  -- the user message it answered
  results         TEXT NOT NULL DEFAULT '[]'      -- JSON [{chunk_id, document_id, rank, score, sources, citation}]
);
CREATE INDEX idx_retrieval_message ON retrieval_events(message_id);

-- Per-conversation choices: which agent personality, which part of the library.
CREATE TABLE conversation_settings (
  conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
  agent_id        TEXT REFERENCES personalities(id) ON DELETE SET NULL,
  project         TEXT NOT NULL DEFAULT '',      -- project memories with this label apply
  knowledge_mode  TEXT NOT NULL DEFAULT 'off' CHECK (knowledge_mode IN ('off', 'all', 'collections')),
  collection_ids  TEXT NOT NULL DEFAULT '[]'      -- JSON, used when knowledge_mode = 'collections'
);

-- ------------------------------------------------------------ memory scopes
ALTER TABLE memories ADD COLUMN scope TEXT NOT NULL DEFAULT 'long_term'
  CHECK (scope IN ('working', 'long_term', 'project', 'preference', 'agent'));
ALTER TABLE memories ADD COLUMN conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE;
ALTER TABLE memories ADD COLUMN agent_id TEXT REFERENCES personalities(id) ON DELETE CASCADE;
ALTER TABLE memories ADD COLUMN project TEXT NOT NULL DEFAULT '';
