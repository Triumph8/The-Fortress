import { createEgress } from "@fortress/egress";
import { createUuidV7 } from "@fortress/core";
import { migrate, SqliteStore } from "@fortress/storage-web";
import { openMemoryDriver } from "@fortress/storage-web/memory";
import { render } from "@testing-library/react";
import { vi } from "vitest";
import { App } from "../src/App.tsx";
import { Runtime } from "../src/runtime.ts";

/* A full app over a real in-memory SQLite database. `fetch` is a spy so tests can
   prove nothing touches the network; `gate` lets a test hold the mock provider mid-reply. */
export async function mountApp(opts: { fetch?: typeof fetch; hash?: string; seed?: (rt: Runtime) => Promise<void> } = {}) {
  const driver = await openMemoryDriver();
  let t = Date.parse("2026-12-13T10:00:00.000Z");
  const clock = { nowMs: () => (t += 1) };
  await migrate(driver, new Date(clock.nowMs()).toISOString());
  const store = new SqliteStore(driver);
  const ids = createUuidV7(clock.nowMs, (n) => crypto.getRandomValues(new Uint8Array(n)));
  const fetchSpy = vi.fn(opts.fetch ?? (async () => { throw new Error("no network in tests"); }));
  let release: (() => void) | null = null;
  let holding = false;
  const gate = {
    hold() { holding = true; },
    release() { holding = false; release?.(); release = null; },
  };
  const pause = () => (holding ? new Promise<void>((r) => (release = r)) : Promise.resolve());
  const runtime = new Runtime(store, clock, ids, { persistent: true }, {
    egress: (audit) => createEgress({ transport: fetchSpy, settings: () => store.getSettings(), audit }),
    pause,
    mcpRoute: (e) => e, // the test page is not served by the app's dev server, so there is no passage
  });
  await runtime.init();
  await opts.seed?.(runtime);
  if (opts.hash) location.hash = opts.hash;
  const view = render(<App runtime={runtime} />);
  return { ...view, runtime, store, fetchSpy, gate };
}
