/* On-device images (D23, contracts/images-spec.md). The native module in modules/fortress-images
   seen as an ImageBridge, and ImageStudio: making a picture from a description with the image model
   the person downloaded, and keeping the pictures (each a PNG and its settings) in the app's
   documents folder, under images/. Pictures are the person's own data: they stay in iPhone backups,
   can be shared one by one through the share sheet, deleted one by one, and are deleted with
   "Delete all data". Nothing here uses the network. */

import type { Clock, IdGenerator } from "@fortress/core";
import { isoFromMs } from "@fortress/core";
import { requireOptionalNativeModule } from "expo";
import { Directory, File, Paths } from "expo-file-system";
import { launchImageLibraryAsync } from "expo-image-picker";
import type { ImageModels } from "./image-models.ts";

export interface ImageStatus {
  availability: "available" | "unavailable";
  reason?: string; // "simulator", "not-in-build"
  memoryBytes?: number;
}

export type ImageEvent =
  | { type: "stage"; stage: "loading" | "generating" | "saving" }
  | { type: "progress"; step: number; of: number }
  | { type: "done"; path: string; width: number; height: number }
  | { type: "cancelled" }
  | { type: "error"; code: string; message: string };

export interface ImageRequest {
  directory: string; // the model's folder
  prompt: string;
  negativePrompt: string;
  steps: number;
  seed: number; // 0 … 2^32 − 1
  guidance: number;
  output: string; // where the PNG is written
  startImage?: string; // a photo to start from (a file path); the engine crops and scales it
  strength?: number; // how much of the photo to change, 0.1 … 0.95 (only with startImage)
}

export interface ImageBridge {
  status(): Promise<ImageStatus>;
  run(request: ImageRequest, onEvent: (e: ImageEvent) => void): { cancel(): void };
}

type NativeEvent = ImageEvent & { id: string };
interface ImagesNative {
  addListener(event: "onEvent", listener: (e: NativeEvent) => void): { remove(): void };
  status(): Promise<ImageStatus>;
  start(id: string, request: string): void;
  cancel(id: string): void;
  excludeFromBackup(path: string): Promise<void>;
}

export function nativeImages(load: () => ImagesNative | null = () => requireOptionalNativeModule<ImagesNative>("FortressImages")) {
  const mod = load();
  if (!mod) return null;
  return { bridge: imageBridgeOver(mod), excludeFromBackup: (p: string) => mod.excludeFromBackup(p) };
}

const FINAL = new Set(["done", "cancelled", "error"]);

/* Exported for tests, which pass a scripted module. */
export function imageBridgeOver(mod: Pick<ImagesNative, "status" | "start" | "cancel" | "addListener">): ImageBridge {
  const handlers = new Map<string, (e: ImageEvent) => void>();
  mod.addListener("onEvent", (e: NativeEvent) => {
    const handler = handlers.get(e.id);
    if (!handler) return;
    if (FINAL.has(e.type)) handlers.delete(e.id);
    const { id: _id, ...event } = e;
    handler(event as ImageEvent);
  });
  let next = 0;
  return {
    status: () => mod.status(),
    run(request, onEvent) {
      const id = `img-${Date.now().toString(36)}-${(next++).toString(36)}`;
      handlers.set(id, onEvent);
      try {
        mod.start(id, JSON.stringify(request));
      } catch (e) {
        handlers.delete(id);
        onEvent({ type: "error", code: "internal", message: `The image model could not start: ${e instanceof Error ? e.message : String(e)}` });
      }
      return { cancel: () => { if (handlers.has(id)) mod.cancel(id); } };
    },
  };
}

/* A picture and how it was made (images-spec §3). */
export interface ImageRecord {
  id: string;
  file: string; // "<id>.png", in the gallery folder
  prompt: string;
  negative_prompt: string;
  seed: number;
  steps: number;
  guidance: number;
  model: string;
  revision: string;
  width: number;
  height: number;
  created_at: string;
  from_photo?: boolean; // started from one of the person's photos (the photo itself is not kept)
  strength?: number; // how much of it was changed
}

/* How much of a photo to change (images-spec §2). */
export const CHANGE = { light: 0.45, medium: 0.6, strong: 0.75 } as const;
export type Change = keyof typeof CHANGE;

/* The file operations the gallery needs; the app passes expo-file-system's, tests their own. */
export interface GalleryFs {
  root: string; // absolute folder path
  ensureRoot(): Promise<void>;
  readText(path: string): Promise<string | null>;
  writeText(path: string, text: string): Promise<void>;
  readBytes(path: string): Promise<Uint8Array>;
  remove(path: string): Promise<void>; // missing is fine
}

export const MAX_PROMPT = 1000;
export const STEPS = { min: 4, max: 50 } as const;
export const GUIDANCE = 7.5;
const INDEX = "images.json";
const join = (dir: string, name: string) => `${dir.replace(/\/+$/, "")}/${name}`;

/* Choosing a photo to start from. The app passes Apple's photo picker (through expo-image-picker),
   which needs no Photos permission: the app gets only the photo the person picks, cropped to a
   square they choose, as a copy in its cache. Tests pass their own. */
export interface PhotoPicker {
  pick(): Promise<string | null>; // a file:// URI, or null when cancelled
  discard(uri: string): Promise<void>; // deletes the copy
}

export function expoPhotoPicker(): PhotoPicker {
  return {
    async pick() {
      const r = await launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 0.9, exif: false });
      return r.canceled ? null : (r.assets[0]?.uri ?? null);
    },
    async discard(uri) {
      const file = new File(uri);
      if (file.exists) file.delete();
    },
  };
}

export type MakeResult = { ok: true; record: ImageRecord } | { ok: false; code: string; message: string };
export type MakeProgress = { stage: "loading" | "generating" | "saving"; step?: number; of?: number };

export class ImageStudio {
  constructor(private readonly d: {
    bridge: ImageBridge; models: ImageModels; fs: GalleryFs; ids: IdGenerator; clock: Clock;
    audit: (detail: Record<string, unknown>) => Promise<void>;
    randomSeed?: () => number; // tests pass a fixed one
    photos?: PhotoPicker | null;
  }) {}

  get photos(): PhotoPicker | null {
    return this.d.photos ?? null;
  }

  status() {
    return this.d.bridge.status();
  }

  /* Whether the image model is downloaded and checked. */
  async ready(): Promise<boolean> {
    return (await this.d.models.directory(this.d.models.current().id)) !== null;
  }

  /* Whether its photo part is too, so a picture can start from a photo. */
  photoReady(): Promise<boolean> {
    return this.d.models.extraReady(this.d.models.current().id);
  }

  async list(): Promise<ImageRecord[]> {
    const text = await this.d.fs.readText(join(this.d.fs.root, INDEX));
    if (!text) return [];
    try {
      const all = JSON.parse(text) as ImageRecord[];
      return Array.isArray(all) ? all : [];
    } catch {
      return [];
    }
  }

  uri(r: ImageRecord) {
    return `file://${encodeURI(join(this.d.fs.root, r.file))}`;
  }

  bytes(r: ImageRecord) {
    return this.d.fs.readBytes(join(this.d.fs.root, r.file));
  }

  /* Makes one picture (images-spec §2). Stop (the signal) cancels it; nothing is kept then. */
  async make(
    input: { prompt: string; negativePrompt?: string; steps?: number; seed?: number; photo?: string; change?: Change },
    onProgress: (p: MakeProgress) => void,
    signal: { aborted: boolean; addEventListener(t: "abort", f: () => void): void; removeEventListener(t: "abort", f: () => void): void },
  ): Promise<MakeResult> {
    const prompt = input.prompt.trim();
    if (!prompt) return { ok: false, code: "empty", message: "Describe the picture first." };
    if (prompt.length > MAX_PROMPT) return { ok: false, code: "too-long", message: `The description is too long (${prompt.length} of ${MAX_PROMPT} characters).` };
    const model = this.d.models.current();
    const directory = await this.d.models.directory(model.id);
    if (!directory) return { ok: false, code: "not-downloaded", message: `${model.title} is not on this iPhone yet. Download it in Settings → On-device models.` };
    if (input.photo && !(await this.photoReady())) {
      return { ok: false, code: "no-photo-part", message: `Starting from a photo needs the ${model.extra?.title.toLowerCase() ?? "photo part"} of ${model.title}. Download it in Settings → On-device models.` };
    }
    const st = await this.d.bridge.status();
    if (st.availability !== "available") {
      return { ok: false, code: "unavailable", message: st.reason === "simulator" ? "Images cannot be made in the iOS Simulator." : "This build of the app cannot make images." };
    }
    const steps = Math.min(STEPS.max, Math.max(STEPS.min, Math.round(input.steps ?? model.defaultSteps)));
    const seed = input.seed !== undefined ? input.seed >>> 0 : (this.d.randomSeed?.() ?? Math.floor(Math.random() * 2 ** 32)) >>> 0;
    const negativePrompt = (input.negativePrompt ?? "").trim().slice(0, MAX_PROMPT);
    const id = this.d.ids.next();
    const file = `${id}.png`;
    await this.d.fs.ensureRoot();
    const output = join(this.d.fs.root, file);
    const photo = input.photo ? decodeURIComponent(input.photo.replace(/^file:\/\//, "")) : null;
    const strength = photo ? CHANGE[input.change ?? "medium"] : null;

    const outcome = await new Promise<ImageEvent>((resolve) => {
      let run: { cancel(): void } | null = null;
      let settled = false;
      const stop = () => run?.cancel();
      const request: ImageRequest = { directory, prompt, negativePrompt, steps, seed, guidance: GUIDANCE, output, ...(photo && strength ? { startImage: photo, strength } : {}) };
      run = this.d.bridge.run(request, (e) => {
        if (e.type === "stage") onProgress({ stage: e.stage });
        else if (e.type === "progress") onProgress({ stage: "generating", step: e.step, of: e.of });
        else {
          settled = true;
          signal.removeEventListener("abort", stop);
          resolve(e);
        }
      });
      if (settled) return;
      if (signal.aborted) run.cancel();
      else signal.addEventListener("abort", stop);
    });
    if (outcome.type === "cancelled") {
      await this.d.fs.remove(output);
      return { ok: false, code: "cancelled", message: "Stopped. No picture was kept." };
    }
    if (outcome.type === "error") {
      await this.d.fs.remove(output);
      return { ok: false, code: outcome.code, message: outcome.message };
    }
    if (outcome.type !== "done") return { ok: false, code: "internal", message: "The image model stopped unexpectedly." };
    const record: ImageRecord = {
      id, file, prompt, negative_prompt: negativePrompt, seed, steps, guidance: GUIDANCE, model: model.id, revision: model.revision,
      width: outcome.width, height: outcome.height, created_at: isoFromMs(this.d.clock.nowMs()),
      ...(strength ? { from_photo: true, strength } : {}),
    };
    await this.save([record, ...(await this.list())]);
    await this.d.audit({ action: "image-created", image: id, model: model.id, steps, seed, ...(strength ? { from_photo: true, strength } : {}) });
    return { ok: true, record };
  }

  async remove(id: string): Promise<void> {
    const all = await this.list();
    const r = all.find((x) => x.id === id);
    if (!r) return;
    await this.d.fs.remove(join(this.d.fs.root, r.file));
    await this.save(all.filter((x) => x.id !== id));
    await this.d.audit({ action: "image-deleted", image: id });
  }

  /* Delete all data: every picture and the list. */
  async clear(): Promise<void> {
    for (const r of await this.list()) await this.d.fs.remove(join(this.d.fs.root, r.file));
    await this.d.fs.remove(join(this.d.fs.root, INDEX));
  }

  private save(records: ImageRecord[]) {
    return this.d.fs.writeText(join(this.d.fs.root, INDEX), JSON.stringify(records));
  }
}

/* Pictures in the app's documents folder, under images/ (kept in backups: they are the person's). */
export function expoGalleryFs(): GalleryFs {
  const dir = new Directory(Paths.document, "images");
  const plain = (uri: string) => decodeURIComponent(uri.replace(/^file:\/\//, ""));
  const file = (path: string) => new File(`file://${encodeURI(path)}`);
  return {
    root: plain(dir.uri).replace(/\/+$/, ""),
    async ensureRoot() {
      if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    },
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
    readBytes: (path) => file(path).bytes(),
    async remove(path) {
      const f = file(path);
      if (f.exists) f.delete();
    },
  };
}
