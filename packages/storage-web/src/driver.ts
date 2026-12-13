/* The minimal SQL surface the store needs. Two implementations: an in-process one
   (tests, fallback) and one that talks to a Web Worker holding the OPFS database. */

export type SqlParam = string | number | null | Uint8Array; // Uint8Array = BLOB
export type Row = Record<string, SqlParam>;

export interface Statement {
  sql: string;
  params?: SqlParam[];
}

export interface SqlDriver {
  query(sql: string, params?: SqlParam[]): Promise<Row[]>;
  /* All statements succeed together or none do. */
  batch(statements: Statement[]): Promise<void>;
  close(): Promise<void>;
}

export interface OpenResult {
  driver: SqlDriver;
  persistent: boolean;
  /* Why the database is not persistent, if it is not. */
  reason?: string;
}
