/* The bridge to MLX models (M6b): the native module in modules/fortress-mlx seen through the
   platform-neutral MlxBridge the shared provider uses, and the model files kept with
   expo-file-system. Each request gets an id; the module sends that request's events as "onEvent"
   until a done or error. Returns null when the module is not in this build (tests, Expo Go). */

import type { MlxBridge, MlxEvent, MlxStatus } from "@fortress/providers";
import { requireOptionalNativeModule } from "expo";
import { Directory, File, Paths } from "expo-file-system";
import type { ModelFs } from "./mlx-models.ts";

type NativeEvent = MlxEvent & { id: string };

interface MlxNative {
  addListener(event: "onEvent", listener: (e: NativeEvent) => void): { remove(): void };
  status(): Promise<MlxStatus>;
  start(id: string, request: string): void;
  cancel(id: string): void;
  excludeFromBackup(path: string): Promise<void>;
}

export const NATIVE_MODULE_NAME = "FortressMLX";

export interface NativeMlx {
  bridge: MlxBridge;
  excludeFromBackup(path: string): Promise<void>;
}

export function nativeMlx(load: () => MlxNative | null = () => requireOptionalNativeModule<MlxNative>(NATIVE_MODULE_NAME)): NativeMlx | null {
  const mod = load();
  if (!mod) return null;
  return { bridge: bridgeOver(mod), excludeFromBackup: (p) => mod.excludeFromBackup(p) };
}

/* Exported for tests, which pass a scripted module. */
export function bridgeOver(mod: Pick<MlxNative, "status" | "start" | "cancel" | "addListener">): MlxBridge {
  const handlers = new Map<string, (e: MlxEvent) => void>();
  mod.addListener("onEvent", (e: NativeEvent) => {
    const handler = handlers.get(e.id);
    if (!handler) return;
    if (e.type === "done" || e.type === "error") handlers.delete(e.id);
    const { id: _id, ...event } = e;
    handler(event as MlxEvent);
  });
  let next = 0;
  return {
    status: () => mod.status(),
    run(request, onEvent) {
      const id = `mlx-${Date.now().toString(36)}-${(next++).toString(36)}`;
      handlers.set(id, onEvent);
      try {
        mod.start(id, JSON.stringify(request));
      } catch (e) {
        handlers.delete(id);
        onEvent({ type: "error", code: "internal", retryable: false, message: `The MLX model could not start: ${e instanceof Error ? e.message : String(e)}` });
      }
      return {
        cancel() {
          if (handlers.has(id)) mod.cancel(id);
        },
      };
    },
  };
}

/* Model files in the app's documents folder, under mlx-models/ (or image-models/). Paths given to Swift are plain
   file paths, without the file:// prefix. */
export function expoModelFs(excludeFromBackup: (path: string) => Promise<void>, folder = "mlx-models"): ModelFs {
  const root = new Directory(Paths.document, folder);
  const plain = (uri: string) => decodeURIComponent(uri.replace(/^file:\/\//, ""));
  const file = (path: string) => new File(`file://${encodeURI(path)}`);
  return {
    dir: (id) => plain(new Directory(root, id).uri).replace(/\/+$/, ""),
    async ensureDir(path) {
      if (!root.exists) root.create({ idempotent: true });
      const d = new Directory(`file://${encodeURI(path)}`);
      if (!d.exists) d.create({ intermediates: true, idempotent: true });
    },
    async size(path) {
      const f = file(path);
      return f.exists ? f.size : null;
    },
    sha256: (path) => file(path).digest("SHA-256"),
    readBytes: (path) => file(path).bytes(),
    async readText(path) {
      const f = file(path);
      return f.exists ? f.text() : null;
    },
    async writeText(path, text) {
      const f = file(path);
      if (f.exists) f.delete();
      f.create();
      await f.write(text);
    },
    async create(path) {
      const f = file(path);
      if (f.exists) f.delete();
      f.create();
      const handle = f.open();
      return {
        write: (chunk) => handle.writeBytes(chunk),
        async close() {
          handle.close();
        },
      };
    },
    async move(from, to) {
      const target = file(to);
      if (target.exists) target.delete();
      await file(from).move(target);
    },
    async remove(path) {
      const f = file(path);
      if (f.exists) return f.delete();
      const d = new Directory(`file://${encodeURI(path)}`);
      if (d.exists) d.delete();
    },
    async freeBytes() {
      return Paths.availableDiskSpace ?? null;
    },
    excludeFromBackup,
  };
}
