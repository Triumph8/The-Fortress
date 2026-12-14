/* A real app over a real SQLite database: the iPhone's driver (storage-native) on Node's built-in
   SQLite through the expo-sqlite stand-in, the shared store and schema, and the shared network
   gateway with a scripted transport, so tests can prove what does and does not leave the phone.
   `gate` holds the test provider mid-reply so Stop can be pressed. */
import { randomBytes } from "node:crypto";
import { jest } from "@jest/globals";
import { createUuidV7, type Settings } from "@fortress/core";
import { createEgress, type Transport } from "@fortress/egress";
import { migrate, SqliteStore } from "@fortress/storage";
import type { FoundationModelsBridge } from "@fortress/providers";
import { openNativeDriver } from "@fortress/storage-native";
import { render } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { openNodeExpoSqlite } from "../../../packages/storage-native/test/node-expo-sqlite.ts";
import { readBuildInfo } from "../src/build-info.ts";
import { Runtime } from "../src/runtime.ts";
import { Shell } from "../src/Shell.tsx";

export async function mount(screen: ReactElement, opts: { transport?: Transport; settings?: Settings; foundationModels?: FoundationModelsBridge } = {}) {
  const driver = await openNativeDriver(openNodeExpoSqlite());
  let t = Date.parse("2026-12-13T10:00:00.000Z");
  const clock = { nowMs: () => (t += 1) };
  await migrate(driver, new Date(clock.nowMs()).toISOString());
  const store = new SqliteStore(driver);
  for (const [k, v] of Object.entries(opts.settings ?? {})) await store.setSetting(k, v);
  const ids = createUuidV7(clock.nowMs, (n) => new Uint8Array(randomBytes(n)));
  const transport = jest.fn<Transport>(opts.transport ?? (async () => { throw new Error("no network in tests"); }));
  let release: (() => void) | null = null;
  let holding = false;
  const gate = {
    hold() { holding = true; },
    release() { holding = false; release?.(); release = null; },
  };
  const pause = () => (holding ? new Promise<void>((r) => (release = r)) : Promise.resolve());
  const runtime = await new Runtime(store, clock, ids, { persistent: true }, {
    egress: (audit) => createEgress({ transport, settings: () => store.getSettings(), audit }),
    pause,
    build: () => readBuildInfo(driver, "engine", opts.foundationModels ?? null),
    foundationModels: opts.foundationModels ?? null,
  }).init();
  const view = await render(<Shell runtime={runtime}>{screen}</Shell>);
  return { ...view, runtime, store, transport, gate };
}

/* A JSON reply as the transport returns it. */
export const json = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300, status,
  text: async () => JSON.stringify(body), json: async () => body, body: null,
});
