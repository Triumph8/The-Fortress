-- The Fortress: migration 0001 (Phase 1 vertical slice).
-- Shared contract: the browser prototype and the iOS app both run this file unchanged.
--
-- Conventions
--   * IDs are UUIDv7 strings (time-ordered, safe to merge across devices).
--   * Timestamps are ISO-8601 UTC strings with milliseconds, e.g. 2026-12-13T09:30:00.000Z.
--   * Booleans are INTEGER 0/1. JSON values are TEXT.
--   * Every statement is idempotent; the runner also records applied versions.
--   * Later phases add tables (projects, documents, agents, …) in new migrations.

CREATE TABLE IF NOT EXISTS schema_migrations (
    version     INTEGER PRIMARY KEY,
    applied_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conversations (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    archived    INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
    id               TEXT PRIMARY KEY,
    conversation_id  TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role             TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system', 'tool')),
    content          TEXT NOT NULL,
    provider_id      TEXT,                      -- which provider produced it (assistant only)
    model_id         TEXT,
    status           TEXT NOT NULL DEFAULT 'complete' CHECK (status IN ('complete', 'partial', 'error')),
    created_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at, id);

-- Provenance rules (see contracts/memory-spec.md):
--   origin:        user_stated | imported | inferred | unverified
--   review_status: pending | confirmed | rejected
--   inferred memories must cite a source; enforced by core, checked by conformance vectors.
CREATE TABLE IF NOT EXISTS memories (
    id                  TEXT PRIMARY KEY,
    content             TEXT NOT NULL,
    category            TEXT NOT NULL DEFAULT '',
    origin              TEXT NOT NULL CHECK (origin IN ('user_stated', 'imported', 'inferred', 'unverified')),
    review_status       TEXT NOT NULL CHECK (review_status IN ('pending', 'confirmed', 'rejected')),
    status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    confidence          REAL CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
    source_message_id   TEXT REFERENCES messages(id) ON DELETE SET NULL,
    source_document_id  TEXT,
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL,
    reviewed_at         TEXT
);
CREATE INDEX IF NOT EXISTS idx_memories_state ON memories(status, review_status);

-- Provider instances the user configured. Locality is NOT stored: it is derived
-- from the provider kind and endpoint every time (see policy-spec.md), so it
-- cannot be edited to bypass the network policy.
CREATE TABLE IF NOT EXISTS provider_configs (
    id            TEXT PRIMARY KEY,
    kind          TEXT NOT NULL,
    display_name  TEXT NOT NULL,
    endpoint      TEXT NOT NULL DEFAULT '',
    enabled       INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
    options       TEXT NOT NULL DEFAULT '{}',   -- JSON: default_model, context_window, …
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL                       -- JSON
);

-- User-visible record of network requests, tool use, approvals and data operations.
CREATE TABLE IF NOT EXISTS audit_events (
    id      TEXT PRIMARY KEY,
    at      TEXT NOT NULL,
    kind    TEXT NOT NULL CHECK (kind IN ('egress', 'tool', 'approval', 'data')),
    detail  TEXT NOT NULL DEFAULT '{}'         -- JSON
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_events(at);
