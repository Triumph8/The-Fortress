/* On-device images (D23, contracts/images-spec.md): the model's catalog entry, downloading a model
   whose files sit in folders, making, stopping, sharing and deleting pictures, and the screens. */
import { createHash } from "node:crypto";
import { describe, expect, it } from "@jest/globals";
import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { gitBlobSha1, type ModelFs } from "../src/mlx-models.ts";
import { IMAGE_CATALOG, type ImageCatalogModel, imageFileUrl } from "../src/image-models.ts";
import { type GalleryFs, type ImageBridge, type ImageEvent, imageBridgeOver, type ImageRequest } from "../src/images.ts";
import { ImagesScreen } from "../src/views/Images.tsx";
import { SettingsScreen } from "../src/views/Settings.tsx";
import { mount } from "./harness.tsx";

const enc = (s: string) => new TextEncoder().encode(s);
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const INTERNET = { "network.internet.enabled": true };

const VOCAB = enc('{"a":0}');
const WEIGHTS = enc("unet-weights-0123456789");
const ENCODER = enc("vae-encoder-weights");
const TINY: ImageCatalogModel = {
  id: "tiny-sd", title: "Tiny image model", repo: "test/tiny-sd", revision: "abc123", license: "MIT", root: "compiled",
  pixels: 64, defaultSteps: 8, note: "For tests.",
  files: [
    { path: "vocab.json", bytes: VOCAB.length, gitSha1: gitBlobSha1(VOCAB) },
    { path: "Unet.mlmodelc/weights/weight.bin", bytes: WEIGHTS.length, sha256: sha256(WEIGHTS) },
  ],
  extra: { title: "Photo part", files: [{ path: "VAEEncoder.mlmodelc/weights/weight.bin", bytes: ENCODER.length, sha256: sha256(ENCODER) }] },
};
const SERVED: Record<string, Uint8Array> = {
  "https://huggingface.co/test/tiny-sd/resolve/abc123/compiled/vocab.json": VOCAB,
  "https://huggingface.co/test/tiny-sd/resolve/abc123/compiled/Unet.mlmodelc/weights/weight.bin": WEIGHTS,
  "https://huggingface.co/test/tiny-sd/resolve/abc123/compiled/VAEEncoder.mlmodelc/weights/weight.bin": ENCODER,
};

/* A model downloaded by the first images build, before the photo part existed. */
function installedWithoutPhotoPart(fs: ReturnType<typeof modelFs>) {
  const dir = "/docs/image-models/tiny-sd";
  fs.files.set(`${dir}/vocab.json`, VOCAB);
  fs.files.set(`${dir}/Unet.mlmodelc/weights/weight.bin`, WEIGHTS);
  fs.files.set(`${dir}/fortress-model.json`, enc(JSON.stringify({ model: "tiny-sd", repo: "test/tiny-sd", revision: "abc123" })));
}

/* Apple's photo picker, scripted: returns the queued photos in turn, records what was deleted. */
function photoPicker(queue: (string | null)[]) {
  const discarded: string[] = [];
  return { discarded, pick: async () => queue.shift() ?? null, discard: async (uri: string) => void discarded.push(uri) };
}

/* Files in memory; creating a file whose folder was never made fails, like a real file system. */
function modelFs() {
  const files = new Map<string, Uint8Array>();
  const dirs = new Set<string>();
  const parent = (p: string) => p.slice(0, p.lastIndexOf("/"));
  const fs: ModelFs & { files: typeof files } = {
    files,
    dir: (id) => `/docs/image-models/${id}`,
    async ensureDir(p) { for (let d = p; d.length > 1; d = parent(d)) dirs.add(d); },
    async size(p) { return files.get(p)?.length ?? null; },
    async sha256(p) { return sha256(files.get(p)!); },
    async readBytes(p) { return files.get(p)!; },
    async readText(p) { const b = files.get(p); return b ? new TextDecoder().decode(b) : null; },
    async writeText(p, t) { files.set(p, enc(t)); },
    async create(p) {
      if (!dirs.has(parent(p))) throw new Error(`no folder for ${p}`);
      files.set(p, new Uint8Array());
      return {
        async write(c) { const old = files.get(p)!; const n = new Uint8Array(old.length + c.length); n.set(old); n.set(c, old.length); files.set(p, n); },
        async close() {},
      };
    },
    async move(a, b) { files.set(b, files.get(a)!); files.delete(a); },
    async remove(p) { for (const k of [...files.keys()]) if (k === p || k.startsWith(`${p}/`)) files.delete(k); },
    async freeBytes() { return 10 * 1024 ** 3; },
    async excludeFromBackup() {},
  };
  return fs;
}

function galleryFs() {
  const files = new Map<string, Uint8Array>();
  const fs: GalleryFs & { files: typeof files } = {
    files, root: "/docs/images",
    async ensureRoot() {},
    async readText(p) { const b = files.get(p); return b ? new TextDecoder().decode(b) : null; },
    async writeText(p, t) { files.set(p, enc(t)); },
    async readBytes(p) { return files.get(p)!; },
    async remove(p) { files.delete(p); },
  };
  return fs;
}

const hub = () => {
  const asked: string[] = [];
  const transport = async (url: string) => {
    asked.push(url);
    const bytes = SERVED[url];
    if (!bytes) return { ok: false, status: 404, text: async () => "", json: async () => null, body: null };
    let sent = false;
    return {
      ok: true, status: 200, text: async () => "", json: async () => null,
      body: { getReader: () => ({ read: async () => (sent ? { done: true, value: undefined } : ((sent = true), { done: false, value: bytes })), cancel: async () => {} }) },
    };
  };
  return { asked, transport };
};

/* A scripted engine: writes a PNG where asked after reporting progress, unless stopped. */
function engine(gallery: ReturnType<typeof galleryFs>, opts: { hold?: boolean } = {}) {
  const requests: ImageRequest[] = [];
  let finish: (() => void) | null = null;
  let stop: (() => void) | null = null;
  const bridge: ImageBridge = {
    status: async () => ({ availability: "available", memoryBytes: 3 * 1024 ** 3 }),
    run(req, onEvent: (e: ImageEvent) => void) {
      requests.push(req);
      const end = () => {
        gallery.files.set(req.output, enc("PNG"));
        onEvent({ type: "done", path: req.output, width: 512, height: 512 });
      };
      queueMicrotask(() => {
        onEvent({ type: "stage", stage: "loading" });
        onEvent({ type: "progress", step: 1, of: req.steps });
        if (opts.hold) finish = end;
        else end();
      });
      stop = () => onEvent({ type: "cancelled" });
      return { cancel: () => stop?.() };
    },
  };
  return { bridge, requests, finish: () => finish?.() };
}

async function withModel(opts: { hold?: boolean; screenEl?: React.ReactElement; downloaded?: boolean; old?: boolean; photos?: ReturnType<typeof photoPicker> } = {}) {
  const { transport, asked } = hub();
  const fs = modelFs();
  if (opts.old) installedWithoutPhotoPart(fs);
  const gallery = galleryFs();
  const e = engine(gallery, opts);
  const mounted = await mount(opts.screenEl ?? <ImagesScreen />, {
    transport: transport as never, settings: INTERNET,
    images: { bridge: e.bridge, fs, gallery, catalog: [TINY], randomSeed: () => 42, ...(opts.photos ? { photos: opts.photos } : {}) },
    ...(opts.downloaded ? { seed: async (r) => expect((await r.imageModels!.download("tiny-sd")).ok).toBe(true) } : {}),
  });
  return { ...mounted, fs, gallery, engine: e, asked };
}

describe("the image model in the catalog", () => {
  it("is pinned to a commit, every file sized and hashed, and only what text-to-image needs", () => {
    const [m] = IMAGE_CATALOG;
    expect(IMAGE_CATALOG).toHaveLength(1);
    expect(m!.revision).toMatch(/^[0-9a-f]{40}$/);
    for (const f of m!.files) {
      expect(f.bytes).toBeGreaterThan(0);
      expect(f.sha256 ?? f.gitSha1).toMatch(f.sha256 ? /^[0-9a-f]{64}$/ : /^[0-9a-f]{40}$/);
      expect(imageFileUrl(m!, f)).toBe(`https://huggingface.co/apple/coreml-stable-diffusion-2-1-base-palettized/resolve/${m!.revision}/split_einsum_v2/compiled/${f.path}`);
    }
    const parts = new Set(m!.files.map((f) => f.path.split("/")[0]));
    expect([...parts].sort()).toEqual(["TextEncoder.mlmodelc", "Unet.mlmodelc", "VAEDecoder.mlmodelc", "merges.txt", "vocab.json"]);
    const total = m!.files.reduce((n, f) => n + f.bytes, 0);
    expect(total).toBeGreaterThan(1_000_000_000);
    expect(total).toBeLessThan(1_100_000_000);
    // The photo part: the image encoder only, about 68 MB, from the same commit.
    expect(new Set(m!.extra!.files.map((f) => f.path.split("/")[0]))).toEqual(new Set(["VAEEncoder.mlmodelc"]));
    for (const f of m!.extra!.files) expect(f.sha256 ?? f.gitSha1).toMatch(f.sha256 ? /^[0-9a-f]{64}$/ : /^[0-9a-f]{40}$/);
    expect(m!.extra!.files.reduce((n, f) => n + f.bytes, 0)).toBe(68_481_311);
  });
});

describe("downloading the image model", () => {
  it("asks first, makes each file's folders, checks every file, and then the Images tab can be used", async () => {
    const { runtime, fs, asked } = await withModel({ screenEl: <SettingsScreen /> });
    const card = await screen.findByLabelText("Tiny image model", {}, { timeout: 5000 });
    await fireEvent.press(within(card).getByLabelText("Download Tiny image model"));
    expect(within(card).getByText(/from huggingface\.co \(test\/tiny-sd\) over the internet/)).toBeTruthy();
    expect(await runtime.images!.ready()).toBe(false);
    await fireEvent.press(within(card).getByLabelText("Confirm download of Tiny image model"));
    await within(card).findByText("On this iPhone", {}, { timeout: 5000 });
    expect(asked).toEqual(Object.keys(SERVED)); // the photo part comes with it
    expect(fs.files.get("/docs/image-models/tiny-sd/Unet.mlmodelc/weights/weight.bin")).toEqual(WEIGHTS);
    expect(await runtime.images!.ready()).toBe(true);
    expect(within(card).getByText("Ready: open the Images tab.")).toBeTruthy();
    const actions = (await runtime.store.listAudit(50)).map((a) => (a.detail as { action?: string; purpose?: string }).action ?? (a.detail as { purpose?: string }).purpose);
    expect(actions).toContain("image-model-ready");
    expect(actions).toContain("image:download");
  });
});

describe("the photo part", () => {
  it("a model downloaded without it stays ready; Settings offers it alone, and only it is fetched", async () => {
    const { runtime, asked } = await withModel({ old: true, screenEl: <SettingsScreen /> });
    expect(await runtime.images!.ready()).toBe(true);
    expect(await runtime.images!.photoReady()).toBe(false);
    const card = await screen.findByLabelText("Tiny image model", {}, { timeout: 5000 });
    expect(within(card).getByText("On this iPhone")).toBeTruthy();
    expect(within(card).getByText(/Photo part \(0 MB\): not downloaded yet/)).toBeTruthy();
    await fireEvent.press(within(card).getByLabelText("Download photo part of Tiny image model"));
    await fireEvent.press(within(card).getByLabelText("Confirm download of Tiny image model"));
    await within(card).findByText("Photo part: on this iPhone.", {}, { timeout: 5000 });
    expect(asked).toEqual([Object.keys(SERVED)[2]]);
    expect(await runtime.images!.photoReady()).toBe(true);
  });

  it("comes with a new download of the model", async () => {
    const { runtime, asked } = await withModel({ downloaded: true });
    expect(asked).toEqual(Object.keys(SERVED));
    expect(await runtime.images!.photoReady()).toBe(true);
  });
});

describe("Images", () => {
  const ready = (opts: { hold?: boolean } = {}) => withModel({ ...opts, downloaded: true });

  it("makes a picture from a description on the phone, keeps it with its settings, and shares it", async () => {
    const { runtime, engine: e, gallery, files } = await ready();
    const box = await screen.findByLabelText("Describe the picture");
    await fireEvent.changeText(box, "  an ice fortress at dawn ");
    await fireEvent.changeText(screen.getByLabelText("Leave out (optional)"), "text");
    await fireEvent.press(screen.getByRole("radio", { name: "Quick" }));
    await fireEvent.press(screen.getByRole("button", { name: "Make picture" }));
    await screen.findByLabelText("Picture: an ice fortress at dawn", {}, { timeout: 5000 });
    expect(e.requests).toEqual([{
      directory: "/docs/image-models/tiny-sd", prompt: "an ice fortress at dawn", negativePrompt: "text", steps: 12, seed: 42, guidance: 7.5,
      output: expect.stringMatching(/^\/docs\/images\/[0-9a-f-]{36}\.png$/),
    }]);
    const [r] = await runtime.images!.list();
    expect(r).toMatchObject({ prompt: "an ice fortress at dawn", negative_prompt: "text", seed: 42, steps: 12, width: 512, height: 512, model: "tiny-sd" });
    expect(gallery.files.has(`/docs/images/${r!.file}`)).toBe(true);
    expect(screen.getByText(/512 × 512 · 12 steps · seed 42/)).toBeTruthy();

    await fireEvent.press(screen.getByLabelText("Share picture: an ice fortress at dawn"));
    await waitFor(() => expect(files.shared.map((s) => [s.name, s.mediaType])).toEqual([["an-ice-fortress-at-dawn.png", "image/png"]]));
    expect((await runtime.store.listAudit(50)).some((a) => (a.detail as { action?: string }).action === "image-created")).toBe(true);
  });

  it("Stop keeps nothing, and the transport is never used while making a picture", async () => {
    const { runtime, engine: e, gallery, transport } = await ready({ hold: true });
    const before = transport.mock.calls.length;
    await fireEvent.changeText(await screen.findByLabelText("Describe the picture"), "a lighthouse");
    await fireEvent.press(screen.getByRole("button", { name: "Make picture" }));
    await screen.findByText("Step 1 of 20", {}, { timeout: 5000 });
    await fireEvent.press(screen.getByRole("button", { name: "Stop" }));
    await screen.findByText("Stopped. No picture was kept.");
    expect(await runtime.images!.list()).toEqual([]);
    expect([...gallery.files.keys()].filter((k) => k.endsWith(".png"))).toEqual([]);
    expect(e.requests).toHaveLength(1);
    expect(transport.mock.calls.length).toBe(before);
  });

  it("deleting asks first and removes the file; Delete all data removes every picture", async () => {
    const { runtime, gallery } = await ready();
    for (const p of ["one", "two"]) {
      await fireEvent.changeText(await screen.findByLabelText("Describe the picture"), p);
      await fireEvent.press(screen.getByRole("button", { name: "Make picture" }));
      await screen.findByLabelText(`Picture: ${p}`, {}, { timeout: 5000 });
    }
    await fireEvent.press(screen.getByLabelText("Delete picture: two"));
    await fireEvent.press(screen.getByRole("button", { name: "Delete" }));
    await waitFor(async () => expect((await runtime.images!.list()).map((r) => r.prompt)).toEqual(["one"]));
    expect([...gallery.files.keys()].filter((k) => k.endsWith(".png"))).toHaveLength(1);

    await runtime.wipe();
    expect(await runtime.images!.list()).toEqual([]);
    expect([...gallery.files.keys()]).toEqual([]);
  });

  it("starts from a photo: picked, changed as much as chosen, recorded, and the picker's copy deleted", async () => {
    const photos = photoPicker(["file:///cache/Image%20Picker/first.jpg", "file:///cache/Image%20Picker/me.jpg"]);
    const { runtime, engine: e } = await withModel({ downloaded: true, photos });
    await fireEvent.press(await screen.findByRole("button", { name: "Start from a photo…" }));
    await screen.findByLabelText("Starting photo");
    await fireEvent.press(screen.getByRole("button", { name: "Another photo…" }));
    await waitFor(() => expect(photos.discarded).toEqual(["file:///cache/Image%20Picker/first.jpg"]));
    expect(screen.getByLabelText("Describe the finished picture")).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "Strong" }));
    expect(screen.getByText(/Faces will not look like the person/)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Describe the finished picture"), "a man in a red cape, comic-book cover art");
    await fireEvent.press(screen.getByRole("button", { name: "Make picture" }));
    await screen.findByLabelText("Picture: a man in a red cape, comic-book cover art", {}, { timeout: 5000 });
    expect(e.requests[0]).toMatchObject({ startImage: "/cache/Image Picker/me.jpg", strength: 0.75, prompt: "a man in a red cape, comic-book cover art" });
    const [r] = await runtime.images!.list();
    expect(r).toMatchObject({ from_photo: true, strength: 0.75 });
    expect(screen.getByText(/from a photo, strong change/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Remove photo" }));
    await waitFor(() => expect(photos.discarded).toEqual(["file:///cache/Image%20Picker/first.jpg", "file:///cache/Image%20Picker/me.jpg"]));
    expect(screen.queryByLabelText("Starting photo")).toBeNull();
    expect(screen.getByLabelText("Describe the picture")).toBeTruthy();
  });

  it("without the photo part, says where to get it and will not start from a photo", async () => {
    const { runtime, engine: e } = await withModel({ old: true, photos: photoPicker([]) });
    expect(await screen.findByText(/download the photo part of the model in Settings → On-device models/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start from a photo…" })).toBeNull();
    expect(await runtime.images!.make({ prompt: "a cape", photo: "file:///cache/me.jpg" }, () => {}, new AbortController().signal)).toMatchObject({
      ok: false, code: "no-photo-part",
    });
    expect(e.requests).toEqual([]);
  });

  it("refuses an empty description, and says when the model is not downloaded", async () => {
    const { runtime } = await withModel();
    expect(await runtime.images!.make({ prompt: "   " }, () => {}, new AbortController().signal)).toMatchObject({ ok: false, code: "empty" });
    expect(await runtime.images!.make({ prompt: "a cat" }, () => {}, new AbortController().signal)).toMatchObject({
      ok: false, code: "not-downloaded", message: "Tiny image model is not on this iPhone yet. Download it in Settings → On-device models.",
    });
    expect(await screen.findByText("Download the image model in Settings → On-device models first.")).toBeTruthy();
  });
});

describe("the bridge to the images module", () => {
  it("routes each request's events by id and forgets it after the last", () => {
    let listener: ((e: ImageEvent & { id: string }) => void) | null = null;
    const started: string[] = [];
    const bridge = imageBridgeOver({
      addListener: (_e, l) => { listener = l; return { remove() {} }; },
      status: async () => ({ availability: "unavailable", reason: "simulator" }),
      start: (id) => void started.push(id),
      cancel: () => {},
    });
    const got: ImageEvent[] = [];
    bridge.run({ directory: "/m", prompt: "p", negativePrompt: "", steps: 4, seed: 1, guidance: 7.5, output: "/o.png" }, (e) => void got.push(e));
    const id = started[0]!;
    listener!({ id, type: "progress", step: 1, of: 4 });
    listener!({ id: "other", type: "progress", step: 9, of: 9 });
    listener!({ id, type: "done", path: "/o.png", width: 512, height: 512 });
    listener!({ id, type: "progress", step: 2, of: 4 }); // after done: ignored
    expect(got).toEqual([{ type: "progress", step: 1, of: 4 }, { type: "done", path: "/o.png", width: 512, height: 512 }]);
  });
});
