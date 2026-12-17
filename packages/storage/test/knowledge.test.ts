/* The knowledge library against real SQLite (FTS5), with the real extractors. */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { strToU8 } from "fflate";
import {
  buildBundle, ConversationService, DEFAULT_PERSONA, type EmbeddingProvider, initialCollectionId, INITIAL_COLLECTIONS,
  KnowledgeService, MemoryService, parseBundle, systemStatus,
} from "@fortress/core";
import { createExtractor } from "../../ingest/src/index.ts";
import { makeDocx, makeEpub, makePdf, OLE_DOC_HEADER, PNG_1X1 } from "../../ingest/test/fixtures.ts";
import { SqliteStore, unzipBundle, zipBundle } from "../src/index.ts";
import { collect, freshStore, handle, ids, scripted, testClock } from "./helpers.ts";

const hash = async (d: Uint8Array | string) => createHash("sha256").update(typeof d === "string" ? Buffer.from(d, "utf8") : d).digest("hex");

const pdfReader = async (bytes: Uint8Array) => {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: bytes.slice(), disableFontFace: true, verbosity: 0 }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const c = await (await doc.getPage(i)).getTextContent();
    pages.push(c.items.map((x) => ("str" in x ? x.str + (x.hasEOL ? "\n" : " ") : "")).join(""));
  }
  const info = (await doc.getMetadata()).info as Record<string, string | undefined>;
  return { pages, title: info.Title ?? null, author: info.Author ?? null, modified: info.ModDate ?? null };
};

/* TEST DOUBLE, not a model: hashes words into 64 buckets so similar wording gives similar vectors. */
function bagOfWords(key = "test-bag-of-words"): EmbeddingProvider & { calls: number } {
  return {
    key,
    calls: 0,
    async embed(texts) {
      this.calls++;
      return texts.map((t) => {
        const v = new Float32Array(64);
        for (const w of t.toLowerCase().match(/[a-z]+/g) ?? []) v[[...w].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 64, 7)]! += 1;
        return v;
      });
    },
  };
}

async function library(opts: { embeddings?: EmbeddingProvider | null } = {}) {
  const { store, driver } = await freshStore();
  const clock = testClock();
  const audit: { kind: string; detail: Record<string, unknown> }[] = [];
  const knowledge = new KnowledgeService({
    repo: store, clock, ids: ids(clock), extract: createExtractor({ pdf: pdfReader }), hash,
    embeddings: async () => (opts.embeddings ? { available: true, provider: opts.embeddings } : { available: false, reason: "No embedding model is configured." }),
    audit: (kind, detail) => audit.push({ kind, detail }),
  });
  await knowledge.ensureInitialCollections();
  const id = async (name: string) => (await store.findCollectionByName(name))!.id;
  return { store, driver, clock, knowledge, audit, id };
}

const imported = <T extends { kind: string }>(o: T) => {
  if (o.kind !== "imported") throw new Error(`not imported: ${JSON.stringify(o)}`);
  return o as T & { kind: "imported" };
};

const SAMPLES = {
  psalm: strToU8("The LORD is my shepherd; I shall not want.\n\nHe maketh me to lie down in green pastures: he leadeth me beside the still waters."),
  knots: makePdf([["The bowline makes a fixed loop that does not slip."], ["The sheet bend joins two ropes of different thickness."]], { title: "Knots Field Card", author: "Field Desk" }),
  starter: makeDocx([{ text: "Feeding", style: "Heading1" }, { text: "Feed the starter equal weights of flour and water each day." }], { title: "Sourdough Starter" }),
  swing: strToU8("<html><head><title>Kettlebell Swing</title></head><body><h1>Hinge</h1><p>Drive the hips forward; let the arms float like ropes.</p></body></html>"),
  alphabet: makeEpub([{ title: "Phoenicia", paragraphs: ["The Phoenician alphabet wrote consonants only."] }, { title: "Greece", paragraphs: ["The Greeks added letters for vowels."] }], { title: "Letters", creator: "A. Scribe" }),
};

describe("collections", () => {
  it("the ten initial collections are created once, and stay deleted when the user deletes one", async () => {
    const { store, knowledge } = await library();
    expect((await store.listCollections()).map((c) => c.name).sort()).toEqual(INITIAL_COLLECTIONS.map((c) => c.name).sort());
    expect((await store.listCollections()).map((c) => c.id)).toContain(initialCollectionId(0));
    await knowledge.deleteCollection(initialCollectionId(2));
    await knowledge.ensureInitialCollections();
    expect(await store.listCollections()).toHaveLength(9);
  });

  it("can be created, renamed and described; names are unique ignoring case", async () => {
    const { store, knowledge } = await library();
    const c = await knowledge.createCollection("  Garden   Notes ", "Seeds and soil");
    expect(c.name).toBe("Garden Notes");
    await expect(knowledge.createCollection("garden notes")).rejects.toThrow(/already a collection/);
    await knowledge.editCollection(c.id, { name: "Allotment", description: "Plot 7" });
    expect(await store.getCollection(c.id)).toMatchObject({ name: "Allotment", description: "Plot 7" });
    await expect(knowledge.editCollection(c.id, { name: " " })).rejects.toThrow(/needs a name/);
  });

  it("deleting a collection removes its documents, passages, index entries and originals", async () => {
    const { store, knowledge, id } = await library();
    const doc = imported(await knowledge.importFile(await id("Recipes and Household"), { name: "starter.docx", bytes: SAMPLES.starter })).document;
    expect(await store.keywordIndexCount(doc.id)).toBeGreaterThan(0);
    expect(await knowledge.deleteCollection(await id("Recipes and Household"))).toEqual({ documents: 1 });
    expect([await store.getDocument(doc.id), await store.getDocumentFile(doc.id), await store.keywordIndexCount()]).toEqual([null, null, 0]);
  });
});

describe("import pipeline", () => {
  it("imports and indexes each supported format locally, keeping the original and source metadata", async () => {
    const { store, knowledge, id } = await library();
    const cases = [
      ["Scripture and Theology", "psalm-23-kjv.txt", SAMPLES.psalm, "txt", "psalm-23-kjv", "filename", ""],
      ["Survival and Practical Skills", "knots.pdf", SAMPLES.knots, "pdf", "Knots Field Card", "detected", "Field Desk"],
      ["Recipes and Household", "starter.docx", SAMPLES.starter, "docx", "Sourdough Starter", "detected", ""],
      ["Fitness and Martial Arts", "swing.html", SAMPLES.swing, "html", "Kettlebell Swing", "detected", ""],
      ["Language and History", "letters.epub", SAMPLES.alphabet, "epub", "Letters", "detected", "A. Scribe"],
    ] as const;
    for (const [collection, name, bytes, format, title, titleSource, author] of cases) {
      const r = imported(await knowledge.importFile(await id(collection), { name, bytes }, { origin: "Test shelf", usage_notes: "Sample" }));
      expect(r.document).toMatchObject({
        format, title, title_source: titleSource, author, original_filename: name, status: "indexed", origin: "Test shelf", usage_notes: "Sample",
        collection_id: await id(collection), size_bytes: bytes.byteLength, sha256: await hash(bytes),
      });
      expect(r.chunks).toBeGreaterThan(0);
      expect(r.document.extraction_confidence).toBeGreaterThan(0.8);
      expect(await store.getDocumentFile(r.document.id)).toEqual(bytes);
      expect(await store.keywordIndexCount(r.document.id)).toBe(r.chunks);
    }
    const pdf = (await store.listDocuments(await id("Survival and Practical Skills")))[0]!;
    expect([pdf.page_count, (await store.listChunks(pdf.id)).map((c) => [c.page_start, c.page_end])]).toEqual([2, [[1, 2]]]);
  });

  it("unsupported files get a clear error and nothing is stored", async () => {
    const { store, knowledge, id, audit } = await library();
    const c = await id("Technology and Development");
    for (const [name, bytes, message] of [
      ["legacy.doc", OLE_DOC_HEADER, /Old Word documents/],
      ["blob.bin", new Uint8Array([0, 159, 146, 150, 0]), /not supported\. Supported:/],
      ["empty.txt", new Uint8Array(), /empty/],
    ] as const) {
      expect(await knowledge.importFile(c, { name, bytes })).toEqual({ kind: "rejected", message: expect.stringMatching(message) });
    }
    expect(await store.listDocuments()).toEqual([]);
    expect(audit.filter((a) => a.kind === "knowledge.import.rejected")).toHaveLength(3);
  });

  it("problem files are kept with an honest status: needs OCR, partial, failed", async () => {
    const { store, knowledge, id } = await library();
    const c = await id("Literature and Fiction");
    const png = imported(await knowledge.importFile(c, { name: "page-photo.png", bytes: PNG_1X1 })).document;
    expect(png).toMatchObject({ status: "needs_ocr", format: "image", title: "page-photo" });
    expect(png.problems[0]!.message).toMatch(/OCR/);
    const scan = imported(await knowledge.importFile(c, { name: "scan.pdf", bytes: makePdf([[], []]) })).document;
    expect(scan.status).toBe("needs_ocr");
    const part = imported(await knowledge.importFile(c, { name: "mixed.pdf", bytes: makePdf([["Readable page text."], []]) })).document;
    expect([part.status, part.problems[0]!.message]).toEqual(["partial", expect.stringMatching(/1 of 2 pages have no text layer/)]);
    const drm = imported(await knowledge.importFile(c, { name: "locked.epub", bytes: makeEpub([{ title: "x", paragraphs: ["y"] }], { title: "Locked", encrypted: true }) })).document;
    expect([drm.status, drm.problems[0]!.message]).toEqual(["failed", expect.stringMatching(/DRM/)]);
    for (const d of [png, scan, part, drm]) expect(await store.getDocumentFile(d.id)).not.toBeNull();
    const blank = imported(await knowledge.importFile(c, { name: "blank.txt", bytes: strToU8("   \n\n ") })).document;
    expect([blank.status, blank.problems.at(-1)!.message]).toEqual(["failed", "No text could be extracted from this file."]);
  });

  it("duplicates are refused in the same collection and flagged in another", async () => {
    const { knowledge, id } = await library();
    const first = imported(await knowledge.importFile(await id("Scripture and Theology"), { name: "psalm.txt", bytes: SAMPLES.psalm })).document;
    const again = await knowledge.importFile(await id("Scripture and Theology"), { name: "psalm-copy.txt", bytes: SAMPLES.psalm });
    expect(again).toMatchObject({ kind: "duplicate", existing: { id: first.id }, message: expect.stringMatching(/duplicates "psalm"/) });
    // same words, different bytes (Windows line endings) still count as the same content
    const crlf = strToU8(new TextDecoder().decode(SAMPLES.psalm).replace(/\n/g, "\r\n"));
    expect((await knowledge.importFile(await id("Scripture and Theology"), { name: "psalm-crlf.txt", bytes: crlf })).kind).toBe("duplicate");
    const elsewhere = imported(await knowledge.importFile(await id("Literature and Fiction"), { name: "psalm.txt", bytes: SAMPLES.psalm }));
    expect(elsewhere.notices[0]).toMatch(/duplicates "psalm" in Scripture and Theology/);
    expect(elsewhere.document.problems[0]!.level).toBe("warning");
  });

  it("metadata corrections survive re-indexing; a new version of the file replaces the passages", async () => {
    const { store, knowledge, id } = await library();
    const doc = imported(await knowledge.importFile(await id("Scripture and Theology"), { name: "psalm.txt", bytes: SAMPLES.psalm })).document;
    await knowledge.editDocument(doc.id, { title: "Psalm 23 (KJV)", author: "King James Version", usage_notes: "Public domain" });
    const re = await knowledge.reindex(doc.id);
    expect(re.document).toMatchObject({ title: "Psalm 23 (KJV)", title_source: "user", author: "King James Version", author_source: "user", usage_notes: "Public domain" });
    const before = (await store.listChunks(doc.id)).map((c) => c.id);
    const v2 = strToU8("The LORD is my shepherd; I shall not want. Surely goodness and mercy shall follow me.");
    const r = await knowledge.reindex(doc.id, { name: "psalm-v2.txt", bytes: v2 });
    expect(r.document).toMatchObject({ title: "Psalm 23 (KJV)", original_filename: "psalm-v2.txt", sha256: await hash(v2), imported_at: doc.imported_at });
    expect(r.document.source_updated_at).not.toBeNull();
    expect(await store.getDocumentFile(doc.id)).toEqual(v2);
    expect((await store.getChunks(before))).toEqual([]);
    expect((await knowledge.search("goodness mercy")).hits[0]!.document.id).toBe(doc.id);
    expect((await knowledge.search("pastures")).hits).toEqual([]);
  });

  it("moving a document moves its passages", async () => {
    const { store, knowledge, id } = await library();
    const doc = imported(await knowledge.importFile(await id("Literature and Fiction"), { name: "psalm.txt", bytes: SAMPLES.psalm })).document;
    await knowledge.editDocument(doc.id, { collection_id: await id("Scripture and Theology") });
    expect(new Set((await store.listChunks(doc.id)).map((c) => c.collection_id))).toEqual(new Set([await id("Scripture and Theology")]));
    expect((await knowledge.search("shepherd", { collectionIds: [await id("Literature and Fiction")] })).hits).toEqual([]);
  });
});

describe("retrieval", () => {
  let realFetch: typeof globalThis.fetch;
  beforeEach(() => {
    realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(() => Promise.reject(new Error("network is off"))) as never; // prove nothing goes out
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  async function stocked(embeddings?: EmbeddingProvider) {
    const lib = await library({ embeddings: embeddings ?? null });
    for (const [c, name, bytes] of [
      ["Scripture and Theology", "psalm.txt", SAMPLES.psalm],
      ["Survival and Practical Skills", "knots.pdf", SAMPLES.knots],
      ["Recipes and Household", "starter.docx", SAMPLES.starter],
      ["Fitness and Martial Arts", "swing.html", SAMPLES.swing],
      ["Language and History", "letters.epub", SAMPLES.alphabet],
    ] as const) imported(await lib.knowledge.importFile(await lib.id(c), { name, bytes }));
    return lib;
  }

  it("keyword search works offline and says semantic search is unavailable", async () => {
    const { knowledge } = await stocked();
    const r = await knowledge.search("Which knot makes a fixed loop?");
    expect(r.mode).toBe("keyword");
    expect(r.semantic).toEqual({ available: false, reason: "No embedding model is configured." });
    expect(r.hits[0]!.document.title).toBe("Knots Field Card");
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("every passage traces back to its document, page and the original text", async () => {
    const { store, knowledge } = await stocked();
    const hit = (await knowledge.search("bowline")).hits[0]!;
    expect(hit.citation).toBe("Knots Field Card — Field Desk, pp. 1–2");
    expect(hit.chunk.text).toContain("The bowline makes a fixed loop that does not slip.");
    expect(await store.getDocumentFile(hit.document.id)).toEqual(SAMPLES.knots);
    expect(hit.document.original_filename).toBe("knots.pdf");
    const heading = (await knowledge.search("vowels")).hits[0]!;
    expect(heading.citation).toBe("Letters — A. Scribe, § Greece");
  });

  it("collections are isolated", async () => {
    const { knowledge, id } = await stocked();
    const recipes = await id("Recipes and Household");
    // no stemming: "water" and "waters" are different words, so ask for both
    expect((await knowledge.search("water waters")).hits.map((h) => h.document.title).sort()).toEqual(["Sourdough Starter", "psalm"]);
    const only = await knowledge.search("water waters", { collectionIds: [recipes] });
    expect(only.hits.map((h) => h.document.title)).toEqual(["Sourdough Starter"]);
    expect(new Set(only.hits.map((h) => h.chunk.collection_id))).toEqual(new Set([recipes]));
    expect((await knowledge.search("water", { collectionIds: [] })).hits).toEqual([]);
  });

  it("filters by format and author", async () => {
    const { knowledge } = await stocked();
    expect((await knowledge.search("water waters", { format: "txt" })).hits.map((h) => h.document.format)).toEqual(["txt"]);
    const byAuthor = (await knowledge.search("the", { author: "a. scribe" })).hits;
    expect(byAuthor.length).toBeGreaterThan(0);
    expect(byAuthor.every((h) => h.document.author === "A. Scribe")).toBe(true);
  });

  it("removing a document removes its index entries, vectors, notes and original", async () => {
    const emb = bagOfWords();
    const { store, knowledge } = await stocked(emb);
    const doc = (await knowledge.search("bowline")).hits[0]!.document;
    await knowledge.addNote(doc.id, "summary", "Two knots, one per page.");
    const chunkIds = (await store.listChunks(doc.id)).map((c) => c.id);
    expect((await store.listEmbeddings(emb.key, {})).filter((e) => chunkIds.includes(e.chunk_id))).toHaveLength(chunkIds.length);
    const total = await store.keywordIndexCount();
    const mine = await store.keywordIndexCount(doc.id);
    expect(mine).toBeGreaterThan(0);
    await knowledge.removeDocument(doc.id);
    expect(await store.keywordIndexCount()).toBe(total - mine);
    expect(await store.keywordIndexCount(doc.id)).toBe(0);
    // semantic search still returns the nearest remaining passages, but never the removed document
    expect((await knowledge.search("bowline")).hits.filter((h) => h.document.id === doc.id)).toEqual([]);
    expect((await knowledge.search("bowline")).hits.filter((h) => h.sources.includes("keyword"))).toEqual([]);
    expect([await store.getDocument(doc.id), await store.getDocumentFile(doc.id), await store.listSourceNotes(doc.id)]).toEqual([null, null, []]);
    expect((await store.listEmbeddings(emb.key, {})).filter((e) => chunkIds.includes(e.chunk_id))).toEqual([]);
    expect(await store.countEmbeddings(emb.key)).toBe((await store.chunksWithoutEmbedding("other-model")).length);
  });

  it("hybrid search fuses keyword and semantic results when an embedding provider is available", async () => {
    const emb = bagOfWords();
    const { store, knowledge } = await stocked(emb);
    expect(await store.countEmbeddings(emb.key)).toBe((await store.chunksWithoutEmbedding("other-model")).length);
    const r = await knowledge.search("arms float like ropes");
    expect([r.mode, r.semantic]).toEqual(["hybrid", { available: true }]);
    expect(r.hits[0]!.document.title).toBe("Kettlebell Swing");
    expect(r.hits[0]!.sources).toEqual(["keyword", "semantic"]);
    expect(await knowledge.semanticStatus()).toEqual({ available: true, key: emb.key, indexed: await store.countEmbeddings(emb.key) });
  });

  it("a failing embedding model never blocks import or keyword search", async () => {
    const broken: EmbeddingProvider = { key: "broken", embed: async () => { throw new Error("model crashed"); } };
    const { knowledge, id } = await library({ embeddings: broken });
    const r = imported(await knowledge.importFile(await id("Scripture and Theology"), { name: "psalm.txt", bytes: SAMPLES.psalm }));
    expect(r.semantic).toEqual({ state: "error", message: expect.stringMatching(/model crashed.*Keyword search still works/) });
    const s = await knowledge.search("shepherd");
    expect([s.mode, s.hits.length, s.semantic.available]).toEqual(["keyword", 1, false]);
  });

  it("records retrievals for relevance tracking", async () => {
    const { store, knowledge } = await stocked();
    const r = await knowledge.search("bowline");
    const e = await knowledge.recordRetrieval(r);
    expect(await store.listRetrievalEvents({})).toEqual([e]);
    expect(e.results[0]).toMatchObject({ rank: 1, document_id: r.hits[0]!.document.id, citation: r.hits[0]!.citation, sources: ["keyword"] });
  });
});

describe("memory and reference knowledge stay separate", () => {
  it("importing documents creates no memories; memories are not searchable as library passages", async () => {
    const { store, knowledge, id, clock } = await library();
    const memories = new MemoryService(store, clock, ids(clock));
    await memories.addStated("My favourite knot is the bowline.");
    imported(await knowledge.importFile(await id("Survival and Practical Skills"), { name: "knots.pdf", bytes: SAMPLES.knots }));
    expect((await store.listMemories()).map((m) => m.content)).toEqual(["My favourite knot is the bowline."]);
    const hits = (await knowledge.search("favourite bowline")).hits;
    expect(hits.every((h) => !h.chunk.text.includes("favourite"))).toBe(true);
  });

  it("in a conversation, memories and passages go to separate, labelled prompt sections, with sources reported", async () => {
    const { store, knowledge, id, clock } = await library();
    imported(await knowledge.importFile(await id("Survival and Practical Skills"), { name: "knots.pdf", bytes: SAMPLES.knots }));
    await new MemoryService(store, clock, ids(clock)).addStated("I sail on weekends.");
    const provider = scripted("p");
    const svc = new ConversationService({ store, clock, ids: ids(clock), persona: DEFAULT_PERSONA, providers: async () => [handle(provider)], knowledge });
    const conv = await svc.create();
    await store.putConversationSettings({ conversation_id: conv.id, agent_id: null, project: "", knowledge_mode: "collections", collection_ids: [await id("Survival and Practical Skills")], progression: false });
    const events = await collect(svc.send(conv.id, "How do I tie a bowline?", new AbortController().signal));
    const system = provider.lastMessages[0]!.content;
    const facts = system.indexOf("Known facts about the user:");
    const ref = system.indexOf("Reference material from the user's library.");
    expect(facts).toBeGreaterThan(0);
    expect(ref).toBeGreaterThan(facts);
    expect(system.slice(facts, ref)).toContain("I sail on weekends.");
    expect(system.slice(facts, ref)).not.toContain("bowline");
    expect(system.slice(ref)).toContain('[1] Knots Field Card — Field Desk, pp. 1–2\n"""\nThe bowline makes a fixed loop');
    const sources = events.find((e) => e.type === "sources");
    expect(sources).toMatchObject({ type: "sources", included: 1, hits: [{ citation: "Knots Field Card — Field Desk, pp. 1–2" }] });
    const user = events.find((e) => e.type === "user")!;
    expect((await store.listRetrievalEvents({ messageId: user.type === "user" ? user.message.id : "" }))).toHaveLength(1);
  });

  it("with the library off (the default), nothing is retrieved", async () => {
    const { store, knowledge, id, clock } = await library();
    imported(await knowledge.importFile(await id("Survival and Practical Skills"), { name: "knots.pdf", bytes: SAMPLES.knots }));
    const provider = scripted("p");
    const svc = new ConversationService({ store, clock, ids: ids(clock), persona: DEFAULT_PERSONA, providers: async () => [handle(provider)], knowledge });
    const conv = await svc.create();
    const events = await collect(svc.send(conv.id, "How do I tie a bowline?", new AbortController().signal));
    expect(events.some((e) => e.type === "sources")).toBe(false);
    expect(provider.lastMessages[0]!.content).not.toContain("Reference material");
    expect(await store.listRetrievalEvents({})).toEqual([]);
  });
});

describe("export and import of the library", () => {
  it("a collection exports with its originals and imports into another database, where search works again", async () => {
    const { store, knowledge, id } = await library();
    const c = await id("Survival and Practical Skills");
    const doc = imported(await knowledge.importFile(c, { name: "knots.pdf", bytes: SAMPLES.knots })).document;
    await knowledge.addNote(doc.id, "interpretation", "Useful for the camping trip.");
    imported(await knowledge.importFile(await id("Scripture and Theology"), { name: "psalm.txt", bytes: SAMPLES.psalm }));

    const zipped = zipBundle(buildBundle(await store.exportData(c), "0.4.0", "2026-12-13T12:00:00.000Z"));
    const target = await library();
    const parsed = parseBundle(unzipBundle(zipped), await target.store.knownIds());
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error));
    expect([parsed.data.documents.length, parsed.data.conversations.length, Object.keys(parsed.data.originals)]).toEqual([1, 0, [doc.id]]);
    const counts = await target.store.importData(parsed.data, "skip");
    expect([counts.collections, counts.documents, counts.originals]).toEqual([
      { inserted: 0, replaced: 0, skipped: 1 }, { inserted: 1, replaced: 0, skipped: 0 }, { inserted: 1, replaced: 0, skipped: 0 },
    ]);
    expect(await target.store.getDocumentFile(doc.id)).toEqual(SAMPLES.knots);
    expect((await target.knowledge.search("bowline")).hits[0]!.citation).toBe("Knots Field Card — Field Desk, pp. 1–2");
    expect((await target.store.listSourceNotes(doc.id)).map((n) => [n.kind, n.author])).toEqual([["interpretation", "user"]]);
    expect((await target.knowledge.search("shepherd")).hits).toEqual([]); // the other collection was not exported
  });

  it("importing the same bundle twice with 'skip' leaves one copy and an intact index", async () => {
    const { store, knowledge, id } = await library();
    imported(await knowledge.importFile(await id("Scripture and Theology"), { name: "psalm.txt", bytes: SAMPLES.psalm }));
    const files = buildBundle(await store.exportData(), "0.4.0", "2026-12-13T12:00:00.000Z");
    const target = await library();
    for (let i = 0; i < 2; i++) {
      const p = parseBundle(files, await target.store.knownIds());
      if (!p.ok) throw new Error(JSON.stringify(p.error));
      await target.store.importData(p.data, i ? "replace" : "skip");
    }
    expect(await target.store.listDocuments()).toHaveLength(1);
    expect(await target.store.keywordIndexCount()).toBe(await store.keywordIndexCount());
    expect((await target.knowledge.search("shepherd")).hits).toHaveLength(1);
  });

  it("a whole-database export round-trips the library exactly", async () => {
    const { store, knowledge, id } = await library();
    imported(await knowledge.importFile(await id("Language and History"), { name: "letters.epub", bytes: SAMPLES.alphabet }));
    const files = buildBundle(await store.exportData(), "0.4.0", "2026-12-13T12:00:00.000Z");
    const { store: fresh } = await freshStore();
    const p = parseBundle(unzipBundle(zipBundle(files)), await fresh.knownIds());
    if (!p.ok) throw new Error(JSON.stringify(p.error));
    await fresh.importData(p.data, "skip");
    expect(await fresh.exportData()).toEqual(await store.exportData());
    expect(fresh).toBeInstanceOf(SqliteStore);
  });
});

/* The demonstration collection in samples/ (built by scripts/make-samples.ts) goes through the
   same import path as a user's files. */
describe("sample library", () => {
  const dir = join(import.meta.dirname, "..", "..", "..", "samples");
  const file = (sub: string, name: string) => ({ name, bytes: new Uint8Array(readFileSync(join(dir, sub, name))), mediaType: "" });

  it("every sample imports with the expected status, title and author; the unsupported one is refused", async () => {
    const { store, knowledge, id } = await library();
    const where: Record<string, string> = {
      "the-fortress-charter.md": "Fortress Identity", "psalm-23-kjv.txt": "Scripture and Theology",
      "kettlebell-swing-basics.html": "Fitness and Martial Arts", "sourdough-starter.docx": "Recipes and Household",
      "knots-field-card.pdf": "Survival and Practical Skills", "alphabet-history.epub": "Language and History",
      "notebook-photo.png": "Literature and Fiction",
    };
    const names = readdirSync(join(dir, "library")).sort();
    expect(names).toEqual(Object.keys(where).sort());
    const out: Record<string, { status: string; title: string; author: string; chunks: number }> = {};
    for (const name of names) {
      const o = imported(await knowledge.importFile(await id(where[name]!), file("library", name)));
      out[name] = { status: o.document.status, title: o.document.title, author: o.document.author, chunks: o.chunks };
    }
    expect(out).toMatchObject({
      "the-fortress-charter.md": { status: "indexed", title: "The Fortress Charter", author: "The Fortress project" },
      "psalm-23-kjv.txt": { status: "indexed", title: "psalm-23-kjv" }, // plain text has no metadata: the file name is used until the user corrects it
      "kettlebell-swing-basics.html": { status: "indexed", title: "Kettlebell Swing Basics", author: "The Fortress project" },
      "sourdough-starter.docx": { status: "indexed", title: "Keeping a Sourdough Starter", author: "The Fortress project" },
      "knots-field-card.pdf": { status: "indexed", title: "Knots Field Card", author: "The Fortress project" },
      "alphabet-history.epub": { status: "indexed", title: "A Short History of the Alphabet", author: "The Fortress project" },
      "notebook-photo.png": { status: "needs_ocr", chunks: 0 },
    });
    for (const [name, r] of Object.entries(out)) if (r.status === "indexed") expect(r.chunks, name).toBeGreaterThan(0);

    const refused = await knowledge.importFile(await id("Literature and Fiction"), file("unsupported", "legacy-notes.doc"));
    expect(refused).toMatchObject({ kind: "rejected" });
    expect(await store.listDocuments()).toHaveLength(7);

    const knots = await knowledge.search("bowline loop", {}, 3);
    expect(knots.hits[0]!.citation).toBe("Knots Field Card — The Fortress project, pp. 1–3"); // three short pages fit one passage; the citation gives the whole range
    const html = await knowledge.search("console scripts ignored", {}, 3);
    expect(html.hits.map((h) => h.chunk.text).join(" ")).not.toContain("scripts are ignored"); // script content is not indexed
    const psalm = await knowledge.search("still waters", { collectionIds: [await id("Scripture and Theology")] }, 3);
    expect(psalm.hits[0]!.chunk.text).toContain("he leadeth me beside the still waters");
  });
});

describe("system status (Dashboard, D9)", () => {
  const provider = (enabled: boolean, availability: "available" | "unavailable") => ({
    config: { id: "p", kind: "mock", display_name: "Test", endpoint: "", enabled, options: {}, created_at: "t", updated_at: "t" },
    locality: "on-device", supported: true, status: { availability, models: [] },
  });

  it("counts what is stored, reports index health and the last export, and says what needs attention", async () => {
    const { store, knowledge, id, clock } = await library({ embeddings: bagOfWords() });
    const empty = await systemStatus({ store, knowledge, providers: async () => [], storage: { persistent: true }, clock });
    expect(empty.attention.map((a) => a.text)).toEqual(["No model provider is switched on, so the Fortress cannot answer."]);
    expect(empty.backup).toEqual({ lastExportAt: null, daysSince: null });

    const c = await id("Literature and Fiction");
    await knowledge.importFile(c, { name: "psalm.txt", bytes: SAMPLES.psalm });
    await knowledge.importFile(c, { name: "page-photo.png", bytes: PNG_1X1 });
    await knowledge.importFile(c, { name: "mixed.pdf", bytes: makePdf([["Readable page text."], []]) });
    await knowledge.importFile(c, { name: "locked.epub", bytes: makeEpub([{ title: "x", paragraphs: ["y"] }], { title: "Locked", encrypted: true }) });
    await new MemoryService(store, clock, ids(clock)).addStated("I prefer metric units", "preferences");
    await store.setSetting("network.internet.enabled", true);
    const s = await systemStatus({ store, knowledge, providers: async () => [provider(true, "unavailable")], storage: { persistent: false }, clock });
    expect(s.stats).toMatchObject({
      conversations: 0, memories: { confirmed: 1, pending: 0, archived: 0 }, collections: INITIAL_COLLECTIONS.length,
      documents: { total: 4, indexed: 1, partial: 1, failed: 1, needs_ocr: 1 }, lastExport: null,
    });
    expect(s.stats.chunks).toBeGreaterThan(0);
    expect(s.stats.keywordIndexed).toBe(s.stats.chunks);
    expect(s.stats.originalsBytes).toBeGreaterThan(SAMPLES.psalm.length);
    expect(s.stats.databaseBytes).toBeGreaterThan(0);
    expect(s.semantic).toMatchObject({ available: true, indexed: s.stats.chunks });
    expect(s.network).toEqual({ localNetwork: false, internet: true });
    expect(s.attention.map((a) => [a.level, a.area])).toEqual([
      ["warn", "storage"], ["warn", "providers"], ["warn", "library"], ["info", "library"], ["info", "library"], ["info", "backup"], ["info", "network"],
    ]);
    expect(s.attention[2]!.text).toBe("1 document could not be read.");

    // An export is the backup; 40 days later it is called out.
    await store.appendAudit({ id: "a1", at: new Date(clock.nowMs()).toISOString(), kind: "data", detail: { action: "export", counts: { documents: 4 } } });
    await store.appendAudit({ id: "a2", at: new Date(clock.nowMs()).toISOString(), kind: "data", detail: { action: "export-collection" } });
    const fresh = await systemStatus({ store, knowledge, providers: async () => [provider(true, "available")], storage: { persistent: true }, clock });
    expect(fresh.backup.daysSince).toBe(0);
    expect(fresh.stats.lastExport).toMatchObject({ detail: { action: "export", counts: { documents: 4 } } });
    expect(fresh.attention.map((a) => a.area)).not.toContain("backup");
    expect(fresh.attention.map((a) => a.area)).not.toContain("providers");
    clock.set(clock.nowMs() + 40 * 86_400_000);
    const late = await systemStatus({ store, knowledge, providers: async () => [provider(true, "available")], storage: { persistent: true }, clock });
    expect(late.attention.find((a) => a.area === "backup")!.text).toBe("The last full export was 40 days ago.");
  });
});

describe("passage references (knowledge-spec §4)", () => {
  const enc = new TextEncoder();
  const md = (title: string, lines: string[]) => enc.encode(`---\ntitle: ${title}\n---\n\n${lines.join("\n")}\n`);
  // Luke 3 says "John" often and has its own 3:16, so plain keyword search ranks it above John 3.
  const books: [string, string[]][] = [
    ["Luke", ["## Luke 3", "", ...Array.from({ length: 15 }, (_, i) => `Luke 3:${i + 1} John came preaching; John baptized; the people asked John.`),
      "Luke 3:16 John answered them all, I indeed baptize you with water."]],
    ["1 John", ["## 1 John 3", "", "1 John 3:15 Whoever hates his brother is a murderer.", "1 John 3:16 By this we know love, because he laid down his life for us."]],
    ["John", ["## John 3", "", "John 3:15 that whoever believes in him should not perish.", "John 3:16 For God so loved the world, that he gave his only born Son.",
      "John 3:17 For God didn't send his Son into the world to judge the world."]],
  ];
  async function bible(embeddings?: EmbeddingProvider) {
    const lib = await library(embeddings ? { embeddings } : {});
    const col = await lib.id("Scripture and Theology");
    for (const [title, lines] of books) imported(await lib.knowledge.importFile(col, { name: `${title}.md`, bytes: md(title, lines), mediaType: "text/markdown" }));
    if (embeddings) await lib.knowledge.embedDocument();
    return lib;
  }

  it("puts the passage with the exact reference first, keyword and hybrid", async () => {
    for (const lib of [await bible(), await bible(bagOfWords())]) {
      const r = await lib.knowledge.search("What does John 3:16 say?");
      expect(r.hits[0]!.document.title).toBe("John");
      expect(r.hits[0]!.chunk.text).toContain("John 3:16 For God so loved the world");
      expect(r.hits.slice(1).map((h) => h.document.title)).not.toContain(undefined);
    }
  });

  it("keeps 1 John apart from John, and finds a numbered book by its number", async () => {
    const { knowledge } = await bible();
    expect((await knowledge.search("1 John 3:16")).hits[0]!.document.title).toBe("1 John");
    const both = await knowledge.search("Compare John 3:16 with 1 John 3:16");
    expect(both.hits.slice(0, 2).map((h) => h.document.title).sort()).toEqual(["1 John", "John"]);
  });

  it("changes nothing for a question without a reference", async () => {
    const { knowledge } = await bible();
    expect((await knowledge.search("baptize with water")).hits[0]!.document.title).toBe("Luke");
  });
});
