/* Semantic search on the iPhone with the sentence embedding built into iOS (scripted here; the
   Swift side is tested on a Mac by ios-ci/swift-test.sh): chosen in the Library, the index built
   and used for search with no network at all, imports embedded as they arrive, a language the
   phone lacks refused, and a changed system embedding refused rather than mixed. */
import { describe, expect, it, jest } from "@jest/globals";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { type EmbeddingsNative, embeddingsOver, nativeEmbeddings } from "../src/embeddings.ts";
import { LibraryScreen } from "../src/views/Library.tsx";
import { SettingsScreen } from "../src/views/Settings.tsx";
import { mount } from "./harness.tsx";

/* A stand-in embedding: words hashed into 16 dimensions, with "warm"/"heat" sharing one. */
const vec = (text: string) => {
  const v = new Array<number>(16).fill(0);
  for (const w of text.toLowerCase().match(/[a-z]+/g) ?? []) {
    const k = w === "heat" || w === "warm" ? "warm" : w;
    v[[...k].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 16, 7)]! += 1;
  }
  return v;
};

function scripted(over: Partial<EmbeddingsNative> = {}): EmbeddingsNative {
  return {
    languages: jest.fn(async () => [{ code: "en", dimension: 16, revision: 1 }, { code: "fr", dimension: 16, revision: 1 }]),
    embed: jest.fn(async (texts: string[]) => ({ ok: true as const, dimension: 16, revision: 1, vectors: texts.map(vec) })),
    ...over,
  };
}

const NOTES = "# Cabin\n\nThe stove keeps the cabin warm through the night.";

describe("on-device semantic search (iPhone)", () => {
  it("builds with the choice on screen even before Save is tapped", async () => {
    const { runtime } = await mount(<LibraryScreen />, {
      embeddings: embeddingsOver(scripted()),
      seed: async (r) => {
        const [col] = await r.store.listCollections();
        await r.knowledge.importFile(col!.id, { name: "cabin.md", bytes: new TextEncoder().encode(NOTES), mediaType: "text/markdown" });
      },
    });
    await fireEvent.press(await screen.findByRole("radio", { name: "On this iPhone · English" }));
    await fireEvent.press(screen.getByRole("button", { name: "Build semantic index" }));
    expect(await screen.findByText("Added vectors for 1 passage.")).toBeTruthy();
    expect((await runtime.settings()).embedding_provider_id).toBe("on-device:en");
  });

  it("is absent without the native module", () => {
    expect(nativeEmbeddings(() => null)).toBeNull();
  });

  it("is chosen in the Library, builds the index and searches with no network", async () => {
    const native = scripted();
    const { runtime, transport } = await mount(<LibraryScreen />, {
      embeddings: embeddingsOver(native),
      seed: async (r) => {
        const [col] = await r.store.listCollections();
        await r.knowledge.importFile(col!.id, { name: "cabin.md", bytes: new TextEncoder().encode(NOTES), mediaType: "text/markdown" });
      },
    });
    await fireEvent.press(await screen.findByRole("radio", { name: "On this iPhone · English" }));
    expect(screen.getByRole("radio", { name: "On this iPhone · French" })).toBeTruthy();
    expect(screen.queryByLabelText("Embedding model")).toBeNull(); // nothing to configure
    await fireEvent.press(screen.getByRole("button", { name: "Save semantic search" }));
    expect((await runtime.settings()).embedding_provider_id).toBe("on-device:en");

    await fireEvent.press(await screen.findByRole("button", { name: "Build semantic index" }));
    expect(await screen.findByText("Added vectors for 1 passage.")).toBeTruthy();
    expect(await screen.findByText("On · 1 passages have vectors from apple-nl-sentence:en:r1:d16")).toBeTruthy();
    expect(await runtime.knowledge.semanticStatus()).toEqual({ available: true, key: "apple-nl-sentence:en:r1:d16", indexed: 1 });

    const r = await runtime.knowledge.search("heat", {}, 5); // no keyword match: only meaning
    expect(r.mode).toBe("hybrid");
    expect(r.hits[0]?.chunk.text).toContain("keeps the cabin warm");
    expect(transport).not.toHaveBeenCalled();
    expect((await runtime.store.listAudit(50)).filter((e) => e.kind === "egress")).toEqual([]);
  });

  it("embeds new imports as they arrive", async () => {
    const { runtime } = await mount(<LibraryScreen />, {
      embeddings: embeddingsOver(scripted()),
      seed: (r) => r.store.setSetting("embedding_provider_id", "on-device:en"),
    });
    const [col] = await runtime.store.listCollections();
    const out = await runtime.knowledge.importFile(col!.id, { name: "cabin.md", bytes: new TextEncoder().encode(NOTES), mediaType: "text/markdown" });
    expect(out).toMatchObject({ kind: "imported", semantic: { state: "indexed" } });
  });

  it("refuses a language the phone has no embedding for, and a changed system embedding", async () => {
    const access = await embeddingsOver(scripted()).access("on-device:ko");
    expect(access).toEqual({ available: false, reason: "This iPhone has no built-in Korean sentence embedding. Choose another in the Library." });

    const changed = await embeddingsOver(scripted({ embed: async (t) => ({ ok: true as const, dimension: 16, revision: 2, vectors: t.map(vec) }) })).access("on-device:en");
    if (!changed.available) throw new Error("expected access");
    await expect(changed.provider.embed(["x"])).rejects.toThrow(/embedding changed while indexing/);

    const refused = await embeddingsOver(scripted({ embed: async () => ({ ok: false as const, message: "This device has no built-in sentence embedding for en." }) })).access("on-device:en");
    if (!refused.available) throw new Error("expected access");
    await expect(refused.provider.embed(["x"])).rejects.toThrow("This device has no built-in sentence embedding for en.");
  });

  it("sends texts in batches", async () => {
    const native = scripted();
    const access = await embeddingsOver(native).access("on-device:en");
    if (!access.available) throw new Error("expected access");
    const vectors = await access.provider.embed(Array.from({ length: 70 }, (_, i) => `text ${i}`));
    expect(vectors).toHaveLength(70);
    expect((native.embed as jest.Mock).mock.calls.map((c) => (c[0] as string[]).length)).toEqual([32, 32, 6]);
  });

  it("without the module, the Library offers only servers and This build says so", async () => {
    await mount(<LibraryScreen />);
    expect(await screen.findByText(/This build has no on-device embeddings/)).toBeTruthy();
    // With the module, but iOS has no embedding (as on the iOS 26.5 Simulator): said so, nothing downloaded.
    await mount(<LibraryScreen />, { embeddings: embeddingsOver(scripted({ languages: async () => [] })) });
    expect(await screen.findByText(/iOS on this iPhone has no built-in sentence embedding, and the app does not download one/)).toBeTruthy();
    await mount(<SettingsScreen focus="build" />, { embeddings: embeddingsOver(scripted()) });
    await waitFor(() => expect(screen.getByText("built into iOS: English, French")).toBeTruthy());
    await mount(<SettingsScreen focus="build" />, { embeddings: embeddingsOver(scripted({ languages: async () => [] })) });
    await waitFor(() => expect(screen.getByText("none built into this iPhone's iOS")).toBeTruthy());
  });
});

/* Apple's contextual embedding (D20), scripted: its files start missing; asking for them is
   refused while Internet is off, then fetched after Confirm; the index then builds and searches
   with no request from the app, and the audit log records the request and outcome. */
describe("Apple's contextual embedding (iPhone, D20)", () => {
  function contextualNative() {
    let assets = false;
    const base = scripted({ languages: jest.fn(async () => []) });
    return Object.assign(base, {
      contextualLanguages: jest.fn(async () => [{ code: "en", dimension: 16, revision: 3, assets, maxTokens: 256, model: "latn" }]),
      requestContextualAssets: jest.fn(async (_language: string) => { assets = true; return { ok: true as const, available: true }; }),
      embedContextual: jest.fn(async (texts: string[]) => ({ ok: true as const, dimension: 16, revision: 3, vectors: texts.map(vec) })),
    });
  }

  it("downloads only with Internet on and after Confirm, then builds and searches offline", async () => {
    const native = contextualNative();
    const { runtime, transport } = await mount(<LibraryScreen />, {
      embeddings: embeddingsOver(native),
      seed: async (r) => {
        const [col] = await r.store.listCollections();
        await r.knowledge.importFile(col!.id, { name: "cabin.md", bytes: new TextEncoder().encode(NOTES), mediaType: "text/markdown" });
      },
    });
    await fireEvent.press(await screen.findByRole("radio", { name: "On this iPhone · English (Apple contextual)" }));
    expect(screen.getByRole("button", { name: "Build semantic index" })).toBeDisabled();

    // Internet off (the default): refused, nothing asked of iOS.
    await fireEvent.press(screen.getByRole("button", { name: "Download Apple's English embedding" }));
    expect(screen.getByText(/iOS will download this embedding from Apple/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Download" }));
    expect(await screen.findByText(/Internet access is switched off/)).toBeTruthy();
    expect(native.requestContextualAssets).not.toHaveBeenCalled();

    await runtime.store.setSetting("network.internet.enabled", true);
    await fireEvent.press(screen.getByRole("button", { name: "Download Apple's English embedding" }));
    await fireEvent.press(screen.getByRole("button", { name: "Download" }));
    expect(await screen.findByText("Apple's English embedding is on this iPhone. Tap Build semantic index.")).toBeTruthy();
    expect(native.requestContextualAssets).toHaveBeenCalledWith("en");

    await waitFor(() => expect(screen.getByRole("button", { name: "Build semantic index" })).not.toBeDisabled());
    await fireEvent.press(screen.getByRole("button", { name: "Build semantic index" }));
    expect(await screen.findByText("Added vectors for 1 passage.")).toBeTruthy();
    expect((await runtime.settings()).embedding_provider_id).toBe("on-device:contextual:en");
    const r = await runtime.knowledge.search("heat", {}, 5);
    expect(r.mode).toBe("hybrid");
    expect(r.hits[0]?.chunk.text).toContain("keeps the cabin warm");
    expect(transport).not.toHaveBeenCalled();
    const outcomes = (await runtime.store.listAudit(50)).filter((e) => e.detail.action === "embedding-download").map((e) => e.detail.outcome);
    expect(outcomes).toEqual(["downloaded", "requested", "blocked"]);
  });

  it("says when the files are missing, and Settings → This build reports it", async () => {
    const access = await embeddingsOver(contextualNative()).access("on-device:contextual:en");
    expect(access).toEqual({ available: false, reason: "Apple's English embedding is not downloaded yet. Download it in the Library (Internet must be on)." });
    const old = await embeddingsOver(scripted()).access("on-device:contextual:en"); // a build without the contextual functions
    expect(old.available).toBe(false);

    await mount(<SettingsScreen focus="build" />, { embeddings: embeddingsOver(contextualNative()) });
    await waitFor(() => expect(screen.getByText("none built into this iPhone's iOS · Apple contextual: available to download (Library → Semantic search)")).toBeTruthy());
  });
});
