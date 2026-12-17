/* The knowledge library (contracts/knowledge-spec.md): collections, the import pipeline,
   re-indexing and retrieval. Reference knowledge only: nothing here creates memories.
   Extraction, hashing and embeddings are injected, so this stays platform-free. */

import { chunkBlocks, type TextBlock } from "./chunking.ts";
import type { IdGenerator } from "./ids.ts";
import { citationLabel, containsReference, cosineSimilarity, decodeVector, encodeVector, type Fused, ftsQuery, passageReferences, reciprocalRankFusion, referenceQuery } from "./retrieval.ts";
import type {
  Chunk, Clock, Collection, DocumentFormat, Iso, LibraryDocument, NoteKind, Problem, RetrievalEvent, Settings, SourceNote,
} from "./types.ts";
import { isoFromMs } from "./types.ts";

/* ------------------------------------------------------------ injected capabilities */

export interface IncomingFile {
  name: string;
  bytes: Uint8Array;
  mediaType?: string;
}

export type Extraction =
  | { kind: "unsupported"; message: string }
  | { kind: "failed"; format: DocumentFormat; mediaType: string; message: string }
  | {
      kind: "extracted";
      format: DocumentFormat;
      mediaType: string;
      title: string | null;
      author: string | null;
      sourceUpdatedAt: Iso | null;
      pageCount: number | null;
      blocks: TextBlock[];
      problems: Problem[];
      confidence: number;
      needsOcr: boolean;
    };

export type Extractor = (file: IncomingFile) => Promise<Extraction>;
export type Hasher = (data: Uint8Array | string) => Promise<string>; // SHA-256, lower-case hex

/* Turns text into vectors. `key` names the model, so vectors from different models never mix. */
export interface EmbeddingProvider {
  readonly key: string;
  embed(texts: string[]): Promise<Float32Array[]>;
}

export type EmbeddingAccess = { available: true; provider: EmbeddingProvider } | { available: false; reason: string };

/* ------------------------------------------------------------ storage contract */

export interface SearchFilter {
  collectionIds?: string[]; // undefined = all collections
  format?: DocumentFormat;
  author?: string;
}

export interface KnowledgeRepository {
  getSettings(): Promise<Settings>;
  setSetting(key: string, value: unknown): Promise<void>;

  listCollections(): Promise<Collection[]>; // by name
  getCollection(id: string): Promise<Collection | null>;
  findCollectionByName(name: string): Promise<Collection | null>; // case-insensitive
  insertCollection(c: Collection): Promise<void>;
  updateCollection(id: string, changes: Partial<Pick<Collection, "name" | "description" | "updated_at">>): Promise<void>;
  deleteCollection(id: string): Promise<void>; // cascades to documents, chunks, index, notes, originals

  listDocuments(collectionId?: string): Promise<LibraryDocument[]>; // newest import first
  getDocument(id: string): Promise<LibraryDocument | null>;
  findDocumentsByHash(sha256: string, contentSha256: string): Promise<LibraryDocument[]>;
  getDocumentFile(id: string): Promise<Uint8Array | null>;
  /* Document, original and chunks in one transaction. */
  insertDocument(d: LibraryDocument, bytes: Uint8Array, chunks: Chunk[]): Promise<void>;
  /* Replace a document's row and all its chunks (and the original if given), in one transaction. */
  replaceDocument(d: LibraryDocument, chunks: Chunk[], bytes?: Uint8Array): Promise<void>;
  updateDocument(id: string, changes: Partial<LibraryDocument>): Promise<void>; // also moves chunks with collection_id
  deleteDocument(id: string): Promise<void>; // cascades: chunks (and their index entries), embeddings, notes, original

  listChunks(documentId: string): Promise<Chunk[]>; // by ordinal
  getChunks(ids: string[]): Promise<Chunk[]>;
  keywordSearch(fts: string, filter: SearchFilter, limit: number): Promise<string[]>; // chunk ids, best first
  listEmbeddings(modelKey: string, filter: SearchFilter): Promise<{ chunk_id: string; vector: Uint8Array }[]>;
  chunksWithoutEmbedding(modelKey: string, documentId?: string): Promise<Chunk[]>;
  putEmbeddings(modelKey: string, rows: { chunk_id: string; vector: Uint8Array; dims: number }[]): Promise<void>;
  countEmbeddings(modelKey: string): Promise<number>;

  insertRetrievalEvent(e: RetrievalEvent): Promise<void>;
  listRetrievalEvents(filter: { messageId?: string; conversationId?: string; limit?: number }): Promise<RetrievalEvent[]>; // newest first

  listSourceNotes(documentId: string): Promise<SourceNote[]>;
  insertSourceNote(n: SourceNote): Promise<void>;
  deleteSourceNote(id: string): Promise<void>;
}

/* ------------------------------------------------------------ initial collections */

export const INITIAL_COLLECTIONS: readonly { name: string; description: string }[] = [
  { name: "Fortress Identity", description: "What the Fortress is, its purpose and rules." },
  { name: "Scripture and Theology", description: "Scripture, commentary and theology." },
  { name: "Voltage Universe", description: "The user's original creative world: characters, places, story notes." },
  { name: "Literature and Fiction", description: "Novels, stories, essays and notes on them." },
  { name: "Fitness and Martial Arts", description: "Training programmes, technique and conditioning." },
  { name: "Technology and Development", description: "Software, hardware, documentation and code notes." },
  { name: "Finance and Vanguard", description: "Personal finance, investing notes and account documents." },
  { name: "Recipes and Household", description: "Recipes, cooking and household know-how." },
  { name: "Survival and Practical Skills", description: "Preparedness, first aid, repair and outdoor skills." },
  { name: "Language and History", description: "Languages, etymology and history." },
];
/* Fixed IDs, so the same collection has the same ID on every device. */
export const initialCollectionId = (i: number) => `01900000-0000-7000-8000-1${String(i + 1).padStart(11, "0")}`;

/* ------------------------------------------------------------ results */

export class KnowledgeError extends Error {
  constructor(readonly code: "not-found" | "name-taken" | "empty-name" | "too-large" | "no-original", message: string) {
    super(message);
    this.name = "KnowledgeError";
  }
}

export type SemanticStatus =
  | { state: "indexed"; chunks: number }
  | { state: "unavailable"; reason: string }
  | { state: "error"; message: string };

export type ImportOutcome =
  | { kind: "rejected"; message: string }
  | { kind: "duplicate"; existing: LibraryDocument; message: string }
  | { kind: "imported"; document: LibraryDocument; chunks: number; semantic: SemanticStatus; notices: string[] };

export interface SearchHit {
  rank: number;
  score: number;
  sources: ("keyword" | "semantic")[];
  chunk: Chunk;
  document: LibraryDocument;
  citation: string;
}

export interface SearchResponse {
  query: string;
  mode: "keyword" | "hybrid";
  filter: SearchFilter;
  hits: SearchHit[];
  semantic: { available: true } | { available: false; reason: string };
}

export interface KnowledgeDeps {
  repo: KnowledgeRepository;
  clock: Clock;
  ids: IdGenerator;
  extract: Extractor;
  hash: Hasher;
  embeddings?: () => Promise<EmbeddingAccess>;
  audit?: (kind: string, detail: Record<string, unknown>) => void;
}

export const MAX_IMPORT_BYTES = 100 * 1024 * 1024;
const EMBED_BATCH = 32;

const normalised = (blocks: TextBlock[]) => blocks.map((b) => b.text).join("\n").toLowerCase().replace(/\s+/g, " ").trim();
const stem = (filename: string) => filename.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "").trim() || filename;

export class KnowledgeService {
  constructor(private readonly d: KnowledgeDeps) {}

  private now() {
    return isoFromMs(this.d.clock.nowMs());
  }

  private audit(kind: string, detail: Record<string, unknown>) {
    this.d.audit?.(kind, detail);
  }

  /* ---------------------------------------------------------- collections */

  /* Create the initial collections once. After that they are the user's to rename or delete. */
  async ensureInitialCollections(): Promise<void> {
    const settings = await this.d.repo.getSettings();
    if (settings.library_seeded === true) return;
    const now = this.now();
    for (let i = 0; i < INITIAL_COLLECTIONS.length; i++) {
      const c = INITIAL_COLLECTIONS[i]!;
      if (await this.d.repo.findCollectionByName(c.name)) continue;
      if (await this.d.repo.getCollection(initialCollectionId(i))) continue;
      await this.d.repo.insertCollection({ id: initialCollectionId(i), name: c.name, description: c.description, created_at: now, updated_at: now });
    }
    await this.d.repo.setSetting("library_seeded", true);
  }

  private async checkName(name: string, exceptId?: string): Promise<string> {
    const n = name.trim().replace(/\s+/g, " ");
    if (!n) throw new KnowledgeError("empty-name", "A collection needs a name.");
    if (n.length > 100) throw new KnowledgeError("empty-name", "Collection names can be up to 100 characters.");
    const other = await this.d.repo.findCollectionByName(n);
    if (other && other.id !== exceptId) throw new KnowledgeError("name-taken", `There is already a collection called "${other.name}".`);
    return n;
  }

  async createCollection(name: string, description = ""): Promise<Collection> {
    const now = this.now();
    const c: Collection = { id: this.d.ids.next(), name: await this.checkName(name), description: description.trim().slice(0, 2000), created_at: now, updated_at: now };
    await this.d.repo.insertCollection(c);
    return c;
  }

  async editCollection(id: string, changes: { name?: string; description?: string }): Promise<void> {
    if (!(await this.d.repo.getCollection(id))) throw new KnowledgeError("not-found", "That collection no longer exists.");
    await this.d.repo.updateCollection(id, {
      ...(changes.name !== undefined ? { name: await this.checkName(changes.name, id) } : {}),
      ...(changes.description !== undefined ? { description: changes.description.trim().slice(0, 2000) } : {}),
      updated_at: this.now(),
    });
  }

  /* Deletes the collection with all its documents, passages, index entries, notes and originals. */
  async deleteCollection(id: string): Promise<{ documents: number }> {
    const docs = await this.d.repo.listDocuments(id);
    await this.d.repo.deleteCollection(id);
    this.audit("knowledge.collection.delete", { collection_id: id, documents: docs.length });
    return { documents: docs.length };
  }

  /* ---------------------------------------------------------- import */

  private async build(
    file: IncomingFile,
    ex: Extraction & { kind: "extracted" | "failed" },
    base: { id: string; collection_id: string; sha256: string; imported_at: Iso; previous?: LibraryDocument },
  ): Promise<{ document: LibraryDocument; chunks: Chunk[] }> {
    const now = this.now();
    const prev = base.previous;
    let blocks: TextBlock[] = [];
    let problems: Problem[] = [];
    let status: LibraryDocument["status"];
    let confidence: number | null = null;
    if (ex.kind === "failed") {
      problems = [{ level: "error", message: ex.message }];
      status = "failed";
    } else {
      blocks = ex.blocks;
      problems = [...ex.problems];
      confidence = Math.max(0, Math.min(1, ex.confidence));
      status = ex.needsOcr ? "needs_ocr" : problems.some((p) => p.level === "error") ? "partial" : "indexed";
    }
    const drafts = chunkBlocks(blocks);
    if (!drafts.length && status !== "needs_ocr" && status !== "failed") {
      status = "failed";
      problems.push({ level: "error", message: "No text could be extracted from this file." });
    }
    if (status === "needs_ocr") {
      problems.push({ level: "warning", message: "This file has no text layer. It was kept, and can be indexed when text recognition (OCR) is available." });
    }
    const detectedTitle = ex.kind === "extracted" ? ex.title?.trim() : "";
    const detectedAuthor = ex.kind === "extracted" ? ex.author?.trim() : "";
    const document: LibraryDocument = {
      id: base.id,
      collection_id: base.collection_id,
      original_filename: file.name,
      title: prev?.title_source === "user" ? prev.title : (detectedTitle || stem(file.name)).slice(0, 500),
      title_source: prev?.title_source === "user" ? "user" : detectedTitle ? "detected" : "filename",
      author: prev?.author_source === "user" ? prev.author : (detectedAuthor ?? "").slice(0, 500),
      author_source: prev?.author_source === "user" ? "user" : detectedAuthor ? "detected" : "none",
      origin: prev?.origin ?? "",
      usage_notes: prev?.usage_notes ?? "",
      format: ex.format,
      media_type: ex.mediaType,
      size_bytes: file.bytes.byteLength,
      sha256: base.sha256,
      content_sha256: blocks.length ? await this.d.hash(normalised(blocks)) : "",
      status,
      extraction_confidence: confidence,
      page_count: ex.kind === "extracted" ? ex.pageCount : null,
      problems,
      imported_at: base.imported_at,
      source_updated_at: ex.kind === "extracted" ? ex.sourceUpdatedAt : null,
      updated_at: now,
    };
    const chunks: Chunk[] = drafts.map((c) => ({ id: this.d.ids.next(), document_id: base.id, collection_id: base.collection_id, ...c }));
    return { document, chunks };
  }

  /* Import one file into a collection. Unsupported files are rejected and nothing is stored;
     anything else is stored with its original, even when extraction fails, and the problems are reported. */
  async importFile(collectionId: string, file: IncomingFile, meta: { origin?: string; usage_notes?: string } = {}): Promise<ImportOutcome> {
    const collection = await this.d.repo.getCollection(collectionId);
    if (!collection) throw new KnowledgeError("not-found", "That collection no longer exists.");
    if (file.bytes.byteLength > MAX_IMPORT_BYTES) {
      return { kind: "rejected", message: `${file.name} is larger than ${MAX_IMPORT_BYTES / 1024 / 1024} MB and was not imported.` };
    }
    let ex: Extraction;
    try {
      ex = await this.d.extract(file);
    } catch (e) {
      ex = { kind: "failed", format: "txt", mediaType: file.mediaType ?? "", message: `Extraction failed: ${e instanceof Error ? e.message : String(e)}` };
    }
    if (ex.kind === "unsupported") {
      this.audit("knowledge.import.rejected", { filename: file.name, reason: ex.message });
      return { kind: "rejected", message: ex.message };
    }

    const sha256 = await this.d.hash(file.bytes);
    const id = this.d.ids.next();
    const built = await this.build(file, ex, { id, collection_id: collectionId, sha256, imported_at: this.now() });
    built.document.origin = (meta.origin ?? "").trim().slice(0, 2000);
    built.document.usage_notes = (meta.usage_notes ?? "").trim().slice(0, 4000);

    const notices: string[] = [];
    const twins = await this.d.repo.findDocumentsByHash(sha256, built.document.content_sha256);
    const same = twins.find((t) => t.collection_id === collectionId);
    if (same) {
      const message = `${file.name} was not imported: it duplicates "${same.title}", already in ${collection.name}.`;
      this.audit("knowledge.import.duplicate", { filename: file.name, existing: same.id });
      return { kind: "duplicate", existing: same, message };
    }
    for (const t of twins) {
      const other = await this.d.repo.getCollection(t.collection_id);
      const message = `This file duplicates "${t.title}" in ${other?.name ?? "another collection"}.`;
      built.document.problems.push({ level: "warning", message });
      notices.push(message);
    }

    await this.d.repo.insertDocument(built.document, file.bytes, built.chunks);
    const semantic = await this.embedDocument(id);
    this.audit("knowledge.import", {
      document_id: id, collection_id: collectionId, format: built.document.format, status: built.document.status, chunks: built.chunks.length,
    });
    return { kind: "imported", document: built.document, chunks: built.chunks.length, semantic, notices };
  }

  /* Re-run extraction and indexing from the stored original (optionally a new version of the file).
     User-corrected title and author are kept. */
  async reindex(documentId: string, replacement?: IncomingFile): Promise<{ document: LibraryDocument; chunks: number; semantic: SemanticStatus }> {
    const prev = await this.d.repo.getDocument(documentId);
    if (!prev) throw new KnowledgeError("not-found", "That document no longer exists.");
    const bytes = replacement?.bytes ?? (await this.d.repo.getDocumentFile(documentId));
    if (!bytes) throw new KnowledgeError("no-original", "The original file is missing, so this document cannot be re-indexed.");
    const file: IncomingFile = replacement ?? { name: prev.original_filename, bytes, mediaType: prev.media_type };
    let ex: Extraction;
    try {
      ex = await this.d.extract(file);
    } catch (e) {
      ex = { kind: "failed", format: prev.format, mediaType: prev.media_type, message: `Extraction failed: ${e instanceof Error ? e.message : String(e)}` };
    }
    if (ex.kind === "unsupported") ex = { kind: "failed", format: prev.format, mediaType: prev.media_type, message: ex.message };
    const built = await this.build(file, ex, {
      id: prev.id, collection_id: prev.collection_id, sha256: replacement ? await this.d.hash(bytes) : prev.sha256, imported_at: prev.imported_at, previous: prev,
    });
    if (replacement) built.document.source_updated_at ??= this.now();
    await this.d.repo.replaceDocument(built.document, built.chunks, replacement?.bytes);
    const semantic = await this.embedDocument(prev.id);
    this.audit("knowledge.reindex", { document_id: prev.id, replaced: !!replacement, status: built.document.status, chunks: built.chunks.length });
    return { document: built.document, chunks: built.chunks.length, semantic };
  }

  /* Manual metadata correction. Corrected title/author are never overwritten by re-indexing. */
  async editDocument(
    id: string,
    changes: { title?: string; author?: string; origin?: string; usage_notes?: string; collection_id?: string; source_updated_at?: Iso | null },
  ): Promise<LibraryDocument> {
    const d = await this.d.repo.getDocument(id);
    if (!d) throw new KnowledgeError("not-found", "That document no longer exists.");
    const next: Partial<LibraryDocument> = { updated_at: this.now() };
    if (changes.title !== undefined) {
      const t = changes.title.trim();
      if (!t) throw new KnowledgeError("empty-name", "A document needs a title.");
      Object.assign(next, { title: t.slice(0, 500), title_source: "user" });
    }
    if (changes.author !== undefined) Object.assign(next, { author: changes.author.trim().slice(0, 500), author_source: changes.author.trim() ? "user" : "none" });
    if (changes.origin !== undefined) next.origin = changes.origin.trim().slice(0, 2000);
    if (changes.usage_notes !== undefined) next.usage_notes = changes.usage_notes.trim().slice(0, 4000);
    if (changes.source_updated_at !== undefined) next.source_updated_at = changes.source_updated_at;
    if (changes.collection_id !== undefined && changes.collection_id !== d.collection_id) {
      if (!(await this.d.repo.getCollection(changes.collection_id))) throw new KnowledgeError("not-found", "That collection no longer exists.");
      next.collection_id = changes.collection_id;
    }
    await this.d.repo.updateDocument(id, next);
    return { ...d, ...next };
  }

  /* Removes the document, its original, its passages and every index entry for them. */
  async removeDocument(id: string): Promise<void> {
    await this.d.repo.deleteDocument(id);
    this.audit("knowledge.remove", { document_id: id });
  }

  /* ---------------------------------------------------------- notes */

  async addNote(documentId: string, kind: NoteKind, text: string, chunkId: string | null = null, author: SourceNote["author"] = "user"): Promise<SourceNote> {
    if (!(await this.d.repo.getDocument(documentId))) throw new KnowledgeError("not-found", "That document no longer exists.");
    const t = text.trim();
    if (!t) throw new KnowledgeError("empty-name", "A note cannot be empty.");
    const n: SourceNote = { id: this.d.ids.next(), document_id: documentId, chunk_id: chunkId, kind, author, text: t.slice(0, 20000), created_at: this.now() };
    await this.d.repo.insertSourceNote(n);
    return n;
  }

  /* ---------------------------------------------------------- semantic index */

  async semanticStatus(): Promise<{ available: true; key: string; indexed: number } | { available: false; reason: string }> {
    const access = this.d.embeddings ? await this.d.embeddings() : { available: false as const, reason: "No embedding model is configured." };
    if (!access.available) return access;
    return { available: true, key: access.provider.key, indexed: await this.d.repo.countEmbeddings(access.provider.key) };
  }

  /* Build missing vectors for one document, or the whole library. Never required: keyword search works without. */
  async embedDocument(documentId?: string): Promise<SemanticStatus> {
    const access = this.d.embeddings ? await this.d.embeddings() : { available: false as const, reason: "No embedding model is configured." };
    if (!access.available) return { state: "unavailable", reason: access.reason };
    const { provider } = access;
    try {
      const todo = await this.d.repo.chunksWithoutEmbedding(provider.key, documentId);
      for (let i = 0; i < todo.length; i += EMBED_BATCH) {
        const batch = todo.slice(i, i + EMBED_BATCH);
        const vectors = await provider.embed(batch.map((c) => (c.heading ? c.heading + "\n" : "") + c.text));
        if (vectors.length !== batch.length) throw new Error("The embedding model returned the wrong number of vectors.");
        await this.d.repo.putEmbeddings(provider.key, batch.map((c, j) => ({ chunk_id: c.id, vector: encodeVector(vectors[j]!), dims: vectors[j]!.length })));
      }
      return { state: "indexed", chunks: todo.length };
    } catch (e) {
      return { state: "error", message: `The semantic index was not updated: ${e instanceof Error ? e.message : String(e)}. Keyword search still works.` };
    }
  }

  /* ---------------------------------------------------------- search */

  async search(query: string, filter: SearchFilter = {}, limit = 8): Promise<SearchResponse> {
    const q = query.trim();
    const pool = Math.max(limit * 3, 20);
    const fts = ftsQuery(q);
    const keyword = fts ? await this.d.repo.keywordSearch(fts, filter, pool) : [];

    let semanticIds: string[] = [];
    let semantic: SearchResponse["semantic"] = { available: false, reason: "No embedding model is configured." };
    const access = this.d.embeddings ? await this.d.embeddings() : null;
    if (access && !access.available) semantic = { available: false, reason: access.reason };
    if (access?.available && q) {
      try {
        const stored = await this.d.repo.listEmbeddings(access.provider.key, filter);
        if (!stored.length) {
          semantic = { available: false, reason: "The semantic index is empty. Build it in the Library." };
        } else {
          const [qv] = await access.provider.embed([q]);
          semanticIds = stored
            .map((s) => ({ id: s.chunk_id, sim: cosineSimilarity(qv!, decodeVector(s.vector)) }))
            .sort((a, b) => b.sim - a.sim || (a.id < b.id ? -1 : 1))
            .slice(0, pool)
            .map((s) => s.id);
          semantic = { available: true };
        }
      } catch (e) {
        semantic = { available: false, reason: `Semantic search failed: ${e instanceof Error ? e.message : String(e)}` };
      }
    }

    const all = reciprocalRankFusion(semantic.available ? [keyword, semanticIds] : [keyword]);
    // Passages that contain a reference from the query ("John 3:16") come first (spec §4).
    const refs = passageReferences(q);
    const refFts = referenceQuery(refs);
    let exact: Fused[] = [];
    if (refFts) {
      const candidates = await this.d.repo.keywordSearch(refFts, filter, 20);
      const texts = new Map((await this.d.repo.getChunks(candidates)).map((c) => [c.id, c.text]));
      exact = candidates
        .filter((id) => refs.some((r) => containsReference(r, texts.get(id) ?? "")))
        .slice(0, 3)
        .map((id) => all.find((f) => f.id === id) ?? { id, score: 1 / 61, bestRank: 1, ranks: [1, null] });
    }
    const fused = [...exact, ...all.filter((f) => !exact.some((e) => e.id === f.id))].slice(0, limit);
    const chunks = new Map((await this.d.repo.getChunks(fused.map((f) => f.id))).map((c) => [c.id, c]));
    const docs = new Map<string, LibraryDocument>();
    const hits: SearchHit[] = [];
    for (const f of fused) {
      const chunk = chunks.get(f.id);
      if (!chunk) continue;
      let doc = docs.get(chunk.document_id);
      if (!doc) {
        const loaded = await this.d.repo.getDocument(chunk.document_id);
        if (!loaded) continue;
        doc = loaded;
        docs.set(doc.id, doc);
      }
      hits.push({
        rank: hits.length + 1,
        score: f.score,
        sources: [f.ranks[0] ? "keyword" : null, f.ranks[1] ? "semantic" : null].filter((x): x is "keyword" | "semantic" => x !== null),
        chunk,
        document: doc,
        citation: citationLabel({ title: doc.title, author: doc.author, page_start: chunk.page_start, page_end: chunk.page_end, heading: chunk.heading }),
      });
    }
    return { query: q, mode: semantic.available ? "hybrid" : "keyword", filter, hits, semantic };
  }

  /* Record a retrieval for relevance tracking; `messageId` links it to the question it answered. */
  async recordRetrieval(r: SearchResponse, link: { conversationId?: string | null; messageId?: string | null } = {}): Promise<RetrievalEvent> {
    const e: RetrievalEvent = {
      id: this.d.ids.next(),
      at: this.now(),
      query: r.query.slice(0, 4000),
      mode: r.mode,
      collection_ids: r.filter.collectionIds ?? [],
      conversation_id: link.conversationId ?? null,
      message_id: link.messageId ?? null,
      results: r.hits.map((h) => ({ chunk_id: h.chunk.id, document_id: h.document.id, rank: h.rank, score: h.score, sources: h.sources, citation: h.citation })),
    };
    await this.d.repo.insertRetrievalEvent(e);
    return e;
  }
}
