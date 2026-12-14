/* Main-thread side of the database worker. Requests are answered in order. */

import type { OpenResult, Row, SqlDriver } from "@fortress/storage";
import type { EngineRequest } from "./engine.ts";

export function openWorkerDriver(): Promise<OpenResult> {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  let nextId = 1;
  const pending = new Map<number, { resolve: (rows: Row[]) => void; reject: (e: Error) => void }>();

  return new Promise((resolveOpen, rejectOpen) => {
    worker.onerror = (e) => rejectOpen(new Error(`Database worker failed to start: ${e.message}`));
    worker.onmessage = (e: MessageEvent) => {
      const msg = e.data;
      if ("ready" in msg) {
        if (!msg.ready) return rejectOpen(new Error(msg.error));
        const send = (payload: { req: EngineRequest } | { close: true }) =>
          new Promise<Row[]>((resolve, reject) => {
            const id = nextId++;
            pending.set(id, { resolve, reject });
            worker.postMessage({ id, ...payload });
          });
        const driver: SqlDriver = {
          query: (sql, params) => send({ req: { kind: "query", sql, ...(params ? { params } : {}) } }),
          batch: async (statements) => void (await send({ req: { kind: "batch", statements } })),
          close: async () => {
            await send({ close: true });
            worker.terminate();
          },
        };
        return resolveOpen({ driver, persistent: msg.persistent, ...(msg.reason ? { reason: msg.reason } : {}) });
      }
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.ok) p.resolve(msg.rows);
      else p.reject(new Error(msg.error));
    };
  });
}
