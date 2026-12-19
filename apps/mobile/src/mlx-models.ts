/* Downloaded models on the iPhone: MLX language models (M6b) and the image model (D23).
   ModelFiles downloads, checks and removes the files of the models in a catalog; MlxModels is it
   for MLX_CATALOG, ImageModels (image-models.ts) for IMAGE_CATALOG. A download happens only when the person taps Download, and goes through the
   network gateway like every other request: it needs Internet switched on in Settings → Network,
   and each file request is in the audit log. Every file is checked against the size and hash the
   catalog pins before it counts; a model is ready only when all of its files are. Nothing that
   is downloaded is run as code: these are weights, a configuration and a tokenizer.

   Models are kept in the app's documents folder (mlx-models/<id>, image-models/<id>) and left out
   of the iPhone's backups: they are large and can be downloaded again. */

import type { CancelSignal, Egress } from "@fortress/core";
import { MLX_CATALOG, type MlxCatalogFile, type MlxCatalogModel, mlxFileUrl, type MlxInstalled } from "@fortress/providers";

/* The file operations the manager needs; the app passes expo-file-system's, tests Node's. */
export interface ModelFs {
  dir(modelId: string): string; // absolute folder path for a model
  ensureDir(path: string): Promise<void>;
  size(path: string): Promise<number | null>; // null when missing
  sha256(path: string): Promise<string>;
  readBytes(path: string): Promise<Uint8Array>;
  readText(path: string): Promise<string | null>;
  writeText(path: string, text: string): Promise<void>;
  create(path: string): Promise<{ write(chunk: Uint8Array): Promise<void>; close(): Promise<void> }>; // replaces any existing file
  move(from: string, to: string): Promise<void>; // replaces `to`
  remove(path: string): Promise<void>; // a file or a folder; missing is fine
  freeBytes(): Promise<number | null>;
  excludeFromBackup(path: string): Promise<void>;
}

/* What every downloadable model has: pinned files in a Hugging Face repository. */
export interface DownloadableModel {
  id: string;
  title: string;
  repo: string;
  revision: string;
  license: string;
  note: string;
  runMemoryBytes?: number;
  files: MlxCatalogFile[];
  /* Files for an optional feature, from the same commit (the image model's photo part). The model
     is ready without them, so a model downloaded before they were added keeps working; a download
     fetches them with the rest, or on their own for a model that is already ready. */
  extra?: { title: string; files: MlxCatalogFile[] };
}

type FileState = "absent" | "partial" | "ready";
/* bytesOnDisk counts every file of the model, its extra files included. */
export type ModelState<M extends DownloadableModel = MlxCatalogModel> = { model: M; state: FileState; bytesOnDisk: number; extra?: FileState };

const allFiles = (m: DownloadableModel) => [...m.files, ...(m.extra?.files ?? [])];
export const downloadBytes = (m: DownloadableModel) => allFiles(m).reduce((n, f) => n + f.bytes, 0);
export type DownloadResult = { ok: true } | { ok: false; code: string; message: string };

const MARKER = "fortress-model.json";
/* Room kept free beyond the download, so the phone is not filled to the brim. */
export const FREE_SPACE_MARGIN = 500 * 1024 * 1024;

const join = (dir: string, name: string) => `${dir.replace(/\/+$/, "")}/${name}`;

export type DownloadJob = { done: number; total: number };

export interface ModelFilesDeps<M extends DownloadableModel> {
  egress: Egress; fs: ModelFs; audit: (detail: Record<string, unknown>) => Promise<void>;
  catalog: readonly M[];
  kind: "mlx" | "image"; // names the audit entries and the network purpose ("mlx:download")
  url: (m: M, f: MlxCatalogFile) => string;
}

export class ModelFiles<M extends DownloadableModel> {
  /* Downloads in progress, kept here (not in a screen) so they go on when Settings is closed. */
  private readonly running = new Map<string, DownloadJob & { stop: () => void }>();
  private readonly watchers = new Set<() => void>();

  protected readonly catalog: readonly M[];

  constructor(private readonly d: ModelFilesDeps<M>) {
    this.catalog = d.catalog;
  }

  model(id: string): M | undefined {
    return this.catalog.find((m) => m.id === id);
  }

  watch(fn: () => void): () => void {
    this.watchers.add(fn);
    return () => void this.watchers.delete(fn);
  }

  jobs(): Record<string, DownloadJob> {
    return Object.fromEntries([...this.running].map(([id, j]) => [id, { done: j.done, total: j.total }]));
  }

  job(modelId: string): DownloadJob | null {
    const j = this.running.get(modelId);
    return j ? { done: j.done, total: j.total } : null;
  }

  /* Starts a download unless one is running for that model; resolves when it ends. */
  start(modelId: string): Promise<DownloadResult> {
    if (this.running.has(modelId)) return Promise.resolve({ ok: false, code: "busy", message: "That model is already downloading." });
    const signal = cancelSignal();
    const job = { done: 0, total: 0, stop: () => signal.abort() };
    this.running.set(modelId, job);
    const notify = () => this.watchers.forEach((w) => w());
    notify();
    return this.download(modelId, { signal, progress: (done, total) => { job.done = done; job.total = total; notify(); } })
      .finally(() => { this.running.delete(modelId); notify(); });
  }

  stop(modelId: string) {
    this.running.get(modelId)?.stop();
  }

  async list(): Promise<ModelState<M>[]> {
    return Promise.all(this.catalog.map(async (model) => {
      const dir = this.d.fs.dir(model.id);
      const marked = await this.marked(model);
      const scan = async (files: MlxCatalogFile[]) => {
        let bytes = 0;
        let complete = true;
        for (const f of files) {
          const n = await this.d.fs.size(join(dir, f.path));
          if (n === null || n !== f.bytes) complete = false;
          bytes += n ?? 0;
          bytes += (await this.d.fs.size(join(dir, `${f.path}.part`))) ?? 0;
        }
        const state: FileState = complete && marked ? "ready" : bytes > 0 ? "partial" : "absent";
        return { bytes, state };
      };
      const base = await scan(model.files);
      const extra = model.extra ? await scan(model.extra.files) : null;
      return { model, state: base.state, bytesOnDisk: base.bytes + (extra?.bytes ?? 0), ...(extra ? { extra: extra.state } : {}) };
    }));
  }

  /* MlxInstalled: the folder of a ready model, for the provider. A cheap check (marker and sizes);
     the hashes were checked when it was downloaded. */
  async directory(modelId: string): Promise<string | null> {
    const model = this.model(modelId);
    if (!model || !(await this.marked(model))) return null;
    const dir = this.d.fs.dir(model.id);
    for (const f of model.files) if ((await this.d.fs.size(join(dir, f.path))) !== f.bytes) return null;
    return dir;
  }

  /* Whether a ready model's extra files are there too (sizes; hashes were checked on download). */
  async extraReady(modelId: string): Promise<boolean> {
    const model = this.model(modelId);
    const dir = await this.directory(modelId);
    if (!model?.extra || !dir) return false;
    for (const f of model.extra.files) if ((await this.d.fs.size(join(dir, f.path))) !== f.bytes) return false;
    return true;
  }

  private async marked(model: M) {
    const text = await this.d.fs.readText(join(this.d.fs.dir(model.id), MARKER));
    try {
      return text !== null && (JSON.parse(text) as { revision?: string }).revision === model.revision;
    } catch {
      return false;
    }
  }

  /* Downloads what is missing, checks every file, then marks the model ready. Files already there
     and correct are kept, so a download that stopped can be continued. */
  async download(modelId: string, opts: { signal?: CancelSignal; progress?: (done: number, total: number) => void } = {}): Promise<DownloadResult> {
    const model = this.model(modelId);
    if (!model) return { ok: false, code: "unknown-model", message: "The app does not know that model." };
    const fs = this.d.fs;
    const dir = fs.dir(model.id);
    const total = downloadBytes(model);
    const kind = this.d.kind;
    await fs.ensureDir(dir);
    await fs.excludeFromBackup(dir);

    let done = 0;
    const todo: MlxCatalogFile[] = [];
    for (const f of allFiles(model)) {
      if (await this.fileOk(dir, f)) done += f.bytes;
      else todo.push(f);
    }
    const needed = todo.reduce((n, f) => n + f.bytes, 0);
    const free = await fs.freeBytes();
    if (free !== null && free < needed + FREE_SPACE_MARGIN) {
      return { ok: false, code: "no-space", message: `Not enough free space: the download needs ${mb(needed)} and ${mb(FREE_SPACE_MARGIN)} should stay free; ${mb(free)} is free.` };
    }
    await this.d.audit({ action: `${kind}-download-started`, model: model.id, revision: model.revision, bytes: needed });
    opts.progress?.(done, total);

    for (const f of todo) {
      const part = join(dir, `${f.path}.part`);
      const target = join(dir, f.path);
      const slash = f.path.lastIndexOf("/");
      if (slash > 0) await fs.ensureDir(join(dir, f.path.slice(0, slash))); // files inside a model's folders (Core ML)
      const out = await fs.create(part);
      let wrote = 0;
      let r: Awaited<ReturnType<Egress["download"]>>;
      try {
        r = await this.d.egress.download(
          { url: this.d.url(model, f), method: "GET", purpose: `${kind}:download`, timeoutMs: 60_000, ...(opts.signal ? { signal: opts.signal } : {}) },
          { write: (c) => out.write(c), progress: (n) => { wrote = n; opts.progress?.(done + n, total); } },
        );
      } finally {
        await out.close();
      }
      if (!r.ok) {
        await fs.remove(part);
        await this.d.audit({ action: `${kind}-download-stopped`, model: model.id, file: f.path, error: r.code });
        return { ok: false, code: r.code, message: r.code === "cancelled" ? "Download stopped." : r.message };
      }
      if (wrote !== f.bytes || !(await this.hashOk(part, f))) {
        await fs.remove(part);
        await this.d.audit({ action: `${kind}-download-rejected`, model: model.id, file: f.path });
        return { ok: false, code: "mismatch", message: `${f.path} did not match the expected size or hash, so it was deleted. Try again later.` };
      }
      await fs.move(part, target);
      done += f.bytes;
      opts.progress?.(done, total);
    }
    await fs.writeText(join(dir, MARKER), JSON.stringify({ model: model.id, repo: model.repo, revision: model.revision }));
    await this.d.audit({ action: `${kind}-model-ready`, model: model.id, revision: model.revision });
    return { ok: true };
  }

  async remove(modelId: string): Promise<void> {
    const model = this.model(modelId);
    if (!model) return;
    await this.d.fs.remove(this.d.fs.dir(model.id));
    await this.d.audit({ action: `${this.d.kind}-model-removed`, model: model.id });
  }

  private async fileOk(dir: string, f: MlxCatalogFile) {
    const path = join(dir, f.path);
    return (await this.d.fs.size(path)) === f.bytes && (await this.hashOk(path, f));
  }

  private async hashOk(path: string, f: MlxCatalogFile) {
    if (f.sha256) return (await this.d.fs.sha256(path)) === f.sha256;
    if (f.gitSha1) return gitBlobSha1(await this.d.fs.readBytes(path)) === f.gitSha1;
    return false;
  }
}

/* MLX language models (M6b), for the mlx provider. */
export class MlxModels extends ModelFiles<MlxCatalogModel> implements MlxInstalled {
  constructor(d: { egress: Egress; fs: ModelFs; audit: (detail: Record<string, unknown>) => Promise<void>; catalog?: readonly MlxCatalogModel[] }) {
    super({ ...d, catalog: d.catalog ?? MLX_CATALOG, kind: "mlx", url: mlxFileUrl });
  }
}

function cancelSignal(): CancelSignal & { abort(): void } {
  const listeners = new Set<() => void>();
  let aborted = false;
  return {
    get aborted() { return aborted; },
    addEventListener: (_: "abort", fn: () => void) => void listeners.add(fn),
    removeEventListener: (_: "abort", fn: () => void) => void listeners.delete(fn),
    abort() {
      if (aborted) return;
      aborted = true;
      listeners.forEach((fn) => fn());
    },
  };
}

const mb = (n: number) => `${Math.round(n / (1024 * 1024))} MB`;

/* Git's object id for a file: SHA-1 of "blob <size>\0" and the bytes. Hugging Face publishes it for
   files not stored with Git LFS (the small ones). */
export function gitBlobSha1(bytes: Uint8Array): string {
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(head.length + bytes.length);
  all.set(head);
  all.set(bytes, head.length);
  return sha1(all);
}

/* SHA-1 (FIPS 180-4), for the small files above; Hermes has no crypto.subtle. */
export function sha1(data: Uint8Array): string {
  const ml = data.length * 8;
  const withPad = ((data.length + 9 + 63) >> 6) << 6;
  const m = new Uint8Array(withPad);
  m.set(data);
  m[data.length] = 0x80;
  const view = new DataView(m.buffer);
  view.setUint32(withPad - 8, Math.floor(ml / 2 ** 32));
  view.setUint32(withPad - 4, ml >>> 0);
  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  for (let off = 0; off < withPad; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 80; i++) {
      const x = w[i - 3]! ^ w[i - 8]! ^ w[i - 14]! ^ w[i - 16]!;
      w[i] = (x << 1) | (x >>> 31);
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let i = 0; i < 80; i++) {
      const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
      const t = (((a << 5) | (a >>> 27)) + f + e + k + w[i]!) >>> 0;
      e = d;
      d = c;
      c = (b << 30) | (b >>> 2);
      b = a;
      a = t;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }
  return [h0, h1, h2, h3, h4].map((h) => (h >>> 0).toString(16).padStart(8, "0")).join("");
}
