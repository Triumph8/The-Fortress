-- 0003: agent tool permissions and MCP tool servers (contracts/tools-spec.md, M5).
-- Never edit this file after release; add 0004 instead.

-- Per-agent grants. An agent is a personality (core or agent). A tool with no row has the
-- default for its risk class; the "always ask" classes can only be "ask" or "deny" (enforced
-- by core when deciding, whatever is stored).
CREATE TABLE tool_grants (
  agent_id   TEXT NOT NULL REFERENCES personalities(id) ON DELETE CASCADE,
  tool_id    TEXT NOT NULL,
  mode       TEXT NOT NULL CHECK (mode IN ('allow', 'ask', 'deny')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (agent_id, tool_id)
);

-- MCP servers the user added (Streamable HTTP). Locality is derived from the endpoint every time,
-- like providers, and every request goes through the egress gate. Off until the user enables it.
CREATE TABLE mcp_servers (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  endpoint    TEXT NOT NULL,
  enabled     INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  tool_risks  TEXT NOT NULL DEFAULT '{}',  -- JSON {tool name: risk class}: the user's classification
  tools       TEXT NOT NULL DEFAULT '[]',  -- JSON: the tool list as last fetched (name, title, description, input schema, annotations)
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
