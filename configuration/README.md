# configuration

Copy `fortress.example.json` to `fortress.json` (git-ignored) to change host, port or
database location. Environment variables (`FORTRESS_HOST`, `FORTRESS_PORT`,
`FORTRESS_DB_PATH`, optionally from `.env`) take precedence. Secrets belong only in `.env`.
