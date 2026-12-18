/* A real app over a real SQLite database: the iPhone's driver (storage-native) on Node's built-in
   SQLite through the expo-sqlite stand-in, the shared store and schema, and the shared network
   gateway with a scripted transport, so tests can prove what does and does not leave the phone.
   `gate` holds the test provider mid-reply so Stop can be pressed. */
import { createHash, randomBytes } from "node:crypto";
import { jest } from "@jest/globals";
import { createUuidV7, type IncomingFile, type Settings } from "@fortress/core";
import { createEgress, type Transport } from "@fortress/egress";
import { migrate, SqliteStore } from "@fortress/storage";
import type { FoundationModelsBridge, MlxBridge, MlxCatalogModel } from "@fortress/providers";
import type { ModelFs } from "../src/mlx-models.ts";
import { openNativeDriver } from "@fortress/storage-native";
import { render } from "@testing-library/react-native";
import type { ReactElement } from "react";
import type { DeviceFiles } from "../src/device-files.ts";
import type { Documents } from "../src/documents.ts";
import type { OnDeviceEmbeddings } from "../src/embeddings.ts";
import { openNodeExpoSqlite } from "../../../packages/storage-native/test/node-expo-sqlite.ts";
import { readBuildInfo } from "../src/build-info.ts";
import { Runtime } from "../src/runtime.ts";
import { Shell } from "../src/Shell.tsx";

/* The file picker and share sheet, scripted: `next` is what the user picks next (null = cancel);
   everything shared is kept in `shared`. */
export function scriptedFiles() {
  const files = {
    next: null as IncomingFile[] | null,
    shared: [] as { bytes: Uint8Array; name: string; mediaType: string }[],
    picks: [] as { multiple: boolean; types?: string[] }[],
    async pick(o: { multiple: boolean; types?: string[] }) {
      files.picks.push(o);
      const n = files.next;
      files.next = null;
      return n;
    },
    async share(bytes: Uint8Array, name: string, mediaType: string) {
      files.shared.push({ bytes, name, mediaType });
    },
  };
  return files satisfies DeviceFiles;
}

type RuntimeImages = NonNullable<ConstructorParameters<typeof Runtime>[4]["images"]>;

export const nodeHash = async (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

export async function mount(screen: ReactElement, opts: { transport?: Transport; settings?: Settings; foundationModels?: FoundationModelsBridge; files?: ReturnType<typeof scriptedFiles>; seed?: (runtime: Runtime) => Promise<unknown>; documents?: Documents; embeddings?: OnDeviceEmbeddings; mlx?: { bridge: MlxBridge; fs: ModelFs; catalog?: readonly MlxCatalogModel[] }; images?: RuntimeImages } = {}) {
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
    build: () => readBuildInfo(driver, "engine", opts.foundationModels ?? null, opts.documents ?? null, opts.embeddings ?? null, opts.mlx?.bridge ?? null, opts.images?.bridge ?? null),
    foundationModels: opts.foundationModels ?? null,
    hash: nodeHash,
    ...(opts.documents ? { pdf: opts.documents.pdf, ocr: opts.documents.ocr } : {}),
    files: opts.files ?? scriptedFiles(),
    embeddings: opts.embeddings ?? null,
    mlx: opts.mlx ?? null,
    images: opts.images ?? null,
  }).init();
  await opts.seed?.(runtime); // data that exists before the screen opens
  const view = await render(<Shell runtime={runtime}>{screen}</Shell>);
  return { ...view, runtime, store, transport, gate, files: runtime.files as ReturnType<typeof scriptedFiles> };
}

/* A JSON reply as the transport returns it. */
export const json = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300, status,
  text: async () => JSON.stringify(body), json: async () => body, body: null,
});
