/* Knowledge Library: collections, import with per-file processing status, documents,
   source inspection, offline search and the optional semantic index. */

import {
  type Chunk, classifyEndpoint, type Collection, type ImportOutcome, type LibraryDocument, type NoteKind, type ProviderConfig,
  type SearchResponse, type SourceNote,
} from "@fortress/core";
import { SUPPORTED_DESCRIPTION } from "@fortress/ingest";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { download, errorText, fileStamp, formatBytes, formatWhen, safeFileName, useApp } from "../context.ts";

const STATUS: Record<LibraryDocument["status"], { label: string; tone: string }> = {
  indexed: { label: "Indexed", tone: "ok" },
  partial: { label: "Partly indexed", tone: "amber" },
  needs_ocr: { label: "Needs OCR", tone: "amber" },
  failed: { label: "Not indexed", tone: "danger" },
};
const FORMAT: Record<LibraryDocument["format"], string> = { txt: "Text", markdown: "Markdown", html: "HTML", docx: "Word", epub: "EPUB", pdf: "PDF", image: "Image" };
const NOTE_KIND: Record<NoteKind, string> = { quotation: "Direct quotation", summary: "Summary of the source", interpretation: "Interpretation", inference: "Inference" };

export function LibraryView() {
  const { runtime, version } = useApp();
  const [collections, setCollections] = useState<Collection[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [docId, setDocId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [cs, docs] = await Promise.all([runtime.store.listCollections(), runtime.store.listDocuments()]);
    setCollections(cs);
    setCounts(docs.reduce<Record<string, number>>((m, d) => ((m[d.collection_id] = (m[d.collection_id] ?? 0) + 1), m), {}));
    setSelected((s) => (s && cs.some((c) => c.id === s) ? s : (cs[0]?.id ?? null)));
  }, [runtime]);

  useEffect(() => {
    void load();
  }, [load, version]);

  return (
    <div className="stack library">
      <Search collections={collections} onOpen={(id) => setDocId(id)} />
      <div className="lib-grid">
        <Collections collections={collections} counts={counts} selected={selected} onSelect={(id) => { setSelected(id); setDocId(null); }} reload={load} />
        {docId
          ? <Inspector id={docId} collections={collections} onClose={() => setDocId(null)} reload={load} />
          : selected && <CollectionDetail collection={collections.find((c) => c.id === selected)!} onOpen={setDocId} reload={load} />}
      </div>
      <Semantic />
    </div>
  );
}

/* ------------------------------------------------------------------ search */
function Search({ collections, onOpen }: { collections: Collection[]; onOpen: (docId: string) => void }) {
  const { runtime } = useApp();
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState("all");
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const r = await runtime.knowledge.search(query, scope === "all" ? {} : { collectionIds: [scope] }, 10);
      await runtime.knowledge.recordRetrieval(r);
      setResult(r);
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <section className="panel" aria-labelledby="l-search">
      <h2 className="section-label" id="l-search">Search the library</h2>
      <form className="toolbar" onSubmit={run} role="search">
        <input type="search" aria-label="Search words" placeholder={"Words or a \"quoted phrase\"…"} value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="Search in" value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="all">All collections</option>
          {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button className="btn small primary" type="submit" disabled={!query.trim()}>Search</button>
      </form>
      {error && <div className="notice" role="status">{error}</div>}
      {result && (
        <div aria-label="Search results">
          <p className="muted small" role="status">
            {result.hits.length} passage{result.hits.length === 1 ? "" : "s"} found · {result.mode === "hybrid" ? "keyword + semantic" : "keyword search"}
            {!result.semantic.available && <> · Semantic search unavailable: {result.semantic.reason}</>}
          </p>
          <ol className="hits">
            {result.hits.map((h) => (
              <li key={h.chunk.id} className="hit">
                <div className="hit-head">
                  <span className="rank">[{h.rank}]</span>
                  <button className="link" type="button" onClick={() => onOpen(h.document.id)}>{h.citation}</button>
                  {h.sources.map((s) => <span key={s} className="tag">{s}</span>)}
                </div>
                <blockquote className="passage">{h.chunk.text}</blockquote>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------- collections */
function Collections(props: { collections: Collection[]; counts: Record<string, number>; selected: string | null; onSelect: (id: string) => void; reload: () => Promise<void> }) {
  const { runtime, changed } = useApp();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const c = await runtime.knowledge.createCollection(name);
      setName("");
      await props.reload();
      props.onSelect(c.id);
      changed();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <section className="panel collections" aria-labelledby="l-collections">
      <h2 className="section-label" id="l-collections">Collections</h2>
      <ul className="col-list">
        {props.collections.map((c) => (
          <li key={c.id}>
            <button type="button" className={`col${c.id === props.selected ? " active" : ""}`} aria-current={c.id === props.selected} onClick={() => props.onSelect(c.id)}>
              <span className="t">{c.name}</span>
              <span className="n" aria-label={`${props.counts[c.id] ?? 0} documents`}>{props.counts[c.id] ?? 0}</span>
            </button>
          </li>
        ))}
      </ul>
      {props.collections.length === 0 && <p className="muted">No collections. Create one to start.</p>}
      <form className="inline-form" onSubmit={create}>
        <label className="field">New collection<input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} /></label>
        <button className="btn small" type="submit" disabled={!name.trim()}>Create</button>
      </form>
      {error && <p className="result danger-text" role="status">{error}</p>}
    </section>
  );
}

type ImportRow = { name: string; state: "waiting" | "working" | "done"; outcome?: ImportOutcome; error?: string };

function CollectionDetail({ collection, onOpen, reload }: { collection: Collection; onOpen: (id: string) => void; reload: () => Promise<void> }) {
  const { runtime, version, changed } = useApp();
  const [docs, setDocs] = useState<LibraryDocument[]>([]);
  const [editing, setEditing] = useState<{ name: string; description: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [origin, setOrigin] = useState("");
  const [usage, setUsage] = useState("");
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [filter, setFilter] = useState<"all" | "attention">("all");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void runtime.store.listDocuments(collection.id).then(setDocs);
  }, [runtime, collection.id, version]);
  useEffect(() => {
    // only when switching collection: a data change elsewhere must not cancel what the user is doing here
    setEditing(null);
    setConfirmDelete(false);
    setError(null);
    setRows([]);
  }, [collection.id]);

  const importFiles = async (files: File[]) => {
    const list: ImportRow[] = files.map((f) => ({ name: f.name, state: "waiting" }));
    setRows(list);
    for (let i = 0; i < files.length; i++) {
      const f = files[i]!;
      setRows((r) => r.map((x, j) => (j === i ? { ...x, state: "working" } : x)));
      let row: ImportRow;
      try {
        const outcome = await runtime.knowledge.importFile(collection.id, { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), mediaType: f.type }, { origin, usage_notes: usage });
        row = { name: f.name, state: "done", outcome };
      } catch (err) {
        row = { name: f.name, state: "done", error: errorText(err) };
      }
      setRows((r) => r.map((x, j) => (j === i ? row : x)));
    }
    setDocs(await runtime.store.listDocuments(collection.id));
    await reload();
    changed();
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    try {
      await runtime.knowledge.editCollection(collection.id, editing);
      setEditing(null);
      await reload();
      changed();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const remove = async () => {
    await runtime.knowledge.deleteCollection(collection.id);
    setConfirmDelete(false);
    await reload();
    changed();
  };

  const exportIt = async () => {
    download(await runtime.exportCollection(collection.id), `${safeFileName(collection.name)}-${fileStamp()}.fortress`, "application/zip");
  };

  const shown = filter === "all" ? docs : docs.filter((d) => d.status !== "indexed" || d.problems.length > 0);

  return (
    <section className="panel col-detail" aria-labelledby="l-detail">
      {editing ? (
        <form className="sub-form" onSubmit={save} aria-label="Edit collection">
          <label className="field">Name<input value={editing.name} maxLength={100} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></label>
          <label className="field">Description<textarea rows={2} maxLength={2000} value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></label>
          <div className="row-actions">
            <button className="btn small primary" type="submit">Save</button>
            <button className="btn small ghost" type="button" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </form>
      ) : (
        <div className="col-head">
          <div>
            <h2 className="section-label" id="l-detail">{collection.name}</h2>
            {collection.description && <p className="muted">{collection.description}</p>}
          </div>
          <div className="row-actions">
            <button className="btn small ghost" type="button" onClick={() => setEditing({ name: collection.name, description: collection.description })}>Rename / edit</button>
            <button className="btn small ghost" type="button" onClick={() => void exportIt()}>Export</button>
            <button className="btn small ghost danger" type="button" onClick={() => setConfirmDelete(true)}>Delete…</button>
          </div>
        </div>
      )}
      {error && <div className="notice" role="status">{error}</div>}
      {confirmDelete && (
        <div className="confirm" role="alertdialog" aria-label="Confirm delete collection">
          <span>Delete “{collection.name}” with its {docs.length} document{docs.length === 1 ? "" : "s"}, their original files, passages, index entries and notes? This cannot be undone. Export it first to keep a copy.</span>
          <button className="btn small primary danger" type="button" onClick={() => void remove()}>Delete permanently</button>
          <button className="btn small ghost" type="button" onClick={() => setConfirmDelete(false)}>Cancel</button>
        </div>
      )}

      <div className="import-box" aria-label="Document import">
        <h3>Import documents</h3>
        <p className="muted small">Supported: {SUPPORTED_DESCRIPTION}. Files are read and indexed on this device; the original is kept.</p>
        <div className="import-fields">
          <label className="field">Origin <span className="hint">Where these came from (optional)</span><input value={origin} maxLength={2000} onChange={(e) => setOrigin(e.target.value)} /></label>
          <label className="field">Copyright / usage notes <span className="hint">Optional</span><input value={usage} maxLength={4000} onChange={(e) => setUsage(e.target.value)} /></label>
        </div>
        <label className="btn small primary file-btn">
          Choose files…
          <input type="file" multiple aria-label="Choose files to import" onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; if (f.length) void importFiles(f); }} />
        </label>
        {rows.length > 0 && <ImportStatus rows={rows} onOpen={onOpen} />}
      </div>

      <div className="doc-toolbar">
        <h3>Documents</h3>
        <div className="tabs compact" role="tablist">
          <button type="button" role="tab" aria-selected={filter === "all"} className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>All<span className="count">{docs.length}</span></button>
          <button type="button" role="tab" aria-selected={filter === "attention"} className={filter === "attention" ? "active" : ""} onClick={() => setFilter("attention")}>
            Needs attention<span className="count">{docs.filter((d) => d.status !== "indexed" || d.problems.length > 0).length}</span>
          </button>
        </div>
      </div>
      {shown.length === 0 ? <p className="muted">{docs.length ? "Nothing needs attention." : "No documents in this collection yet."}</p> : (
        <ul className="doc-list" aria-label="Documents">
          {shown.map((d) => (
            <li key={d.id}>
              <button type="button" className="doc" onClick={() => onOpen(d.id)}>
                <span className="t">{d.title}</span>
                <span className="meta">
                  <span>{FORMAT[d.format]}</span>
                  {d.author && <span>{d.author}</span>}
                  {d.page_count !== null && <span>{d.page_count} pages</span>}
                  <span>{formatWhen(d.imported_at)}</span>
                </span>
                <span className={`tag ${STATUS[d.status].tone}`}>{STATUS[d.status].label}</span>
                {d.problems.length > 0 && <span className="tag amber">{d.problems.length} note{d.problems.length === 1 ? "" : "s"}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ImportStatus({ rows, onOpen }: { rows: ImportRow[]; onOpen: (id: string) => void }) {
  const done = rows.filter((r) => r.state === "done").length;
  return (
    <div className="import-status" aria-label="Processing status">
      <p className="small muted" role="status">{done < rows.length ? `Processing ${done + 1} of ${rows.length}…` : `Finished ${rows.length} file${rows.length === 1 ? "" : "s"}.`}</p>
      <ul>
        {rows.map((r, i) => {
          const o = r.outcome;
          let tag = <span className="tag">Waiting</span>;
          let text = "";
          if (r.state === "working") tag = <span className="tag cyan">Reading…</span>;
          if (r.error) [tag, text] = [<span className="tag danger">Error</span>, r.error];
          if (o?.kind === "rejected") [tag, text] = [<span className="tag danger">Not imported</span>, o.message];
          if (o?.kind === "duplicate") [tag, text] = [<span className="tag amber">Duplicate</span>, o.message];
          if (o?.kind === "imported") {
            const s = STATUS[o.document.status];
            tag = <span className={`tag ${s.tone}`}>{s.label}</span>;
            const semantic = o.semantic.state === "indexed" ? "semantic index updated" : o.semantic.state === "error" ? o.semantic.message : "keyword index only";
            text = [`${o.chunks} passage${o.chunks === 1 ? "" : "s"}`, semantic, ...o.document.problems.map((p) => p.message)].join(" · ");
          }
          return (
            <li key={i}>
              <span className="file">{r.name}</span> {tag}
              {text && <span className="small"> {text}</span>}
              {o?.kind === "imported" && <> <button className="link small" type="button" onClick={() => onOpen(o.document.id)}>Inspect</button></>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* --------------------------------------------------------- source inspection */
function Inspector({ id, collections, onClose, reload }: { id: string; collections: Collection[]; onClose: () => void; reload: () => Promise<void> }) {
  const { runtime, version, changed } = useApp();
  const [doc, setDoc] = useState<LibraryDocument | null>(null);
  const [chunks, setChunks] = useState<Chunk[]>([]);
  const [notes, setNotes] = useState<SourceNote[]>([]);
  const [form, setForm] = useState({ title: "", author: "", origin: "", usage_notes: "", collection_id: "", source_updated_at: "" });
  const [noteKind, setNoteKind] = useState<NoteKind>("interpretation");
  const [noteText, setNoteText] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const d = await runtime.store.getDocument(id);
    setDoc(d);
    if (!d) return;
    setForm({
      title: d.title, author: d.author, origin: d.origin, usage_notes: d.usage_notes, collection_id: d.collection_id,
      source_updated_at: d.source_updated_at ? d.source_updated_at.slice(0, 10) : "",
    });
    setChunks(await runtime.store.listChunks(id));
    setNotes(await runtime.store.listSourceNotes(id));
  }, [runtime, id]);

  useEffect(() => {
    void load();
  }, [load, version]);

  if (!doc) return <section className="panel"><p className="muted">This document no longer exists.</p><button className="btn small" type="button" onClick={onClose}>Back</button></section>;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await runtime.knowledge.editDocument(doc.id, {
        ...(form.title !== doc.title ? { title: form.title } : {}),
        ...(form.author !== doc.author ? { author: form.author } : {}),
        origin: form.origin, usage_notes: form.usage_notes, collection_id: form.collection_id,
        source_updated_at: form.source_updated_at ? new Date(form.source_updated_at + "T00:00:00Z").toISOString() : null,
      });
      setMessage("Saved.");
      await load();
      await reload();
      changed();
    } catch (err) {
      setMessage(errorText(err));
    }
  };

  const reindex = async (file?: File) => {
    setBusy(true);
    try {
      const r = await runtime.knowledge.reindex(doc.id, file ? { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), mediaType: file.type } : undefined);
      setMessage(`${file ? "Replaced and re-indexed" : "Re-indexed"}: ${r.chunks} passages, ${STATUS[r.document.status].label.toLowerCase()}.`);
      await load();
      changed();
    } catch (err) {
      setMessage(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const original = async () => {
    const bytes = await runtime.store.getDocumentFile(doc.id);
    if (bytes) download(bytes, doc.original_filename, doc.media_type || "application/octet-stream");
    else setMessage("The original file is missing.");
  };

  const addNote = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await runtime.knowledge.addNote(doc.id, noteKind, noteText);
      setNoteText("");
      setNotes(await runtime.store.listSourceNotes(doc.id));
    } catch (err) {
      setMessage(errorText(err));
    }
  };

  const remove = async () => {
    await runtime.knowledge.removeDocument(doc.id);
    await reload();
    changed();
    onClose();
  };

  const s = STATUS[doc.status];
  return (
    <section className="panel inspector" aria-labelledby="l-inspect">
      <div className="col-head">
        <div>
          <button className="btn small ghost" type="button" onClick={onClose}>← Back to collection</button>
          <h2 className="section-label" id="l-inspect">{doc.title}</h2>
        </div>
        <div className="row-actions">
          <button className="btn small ghost" type="button" onClick={() => void original()}>Download original</button>
          <button className="btn small ghost" type="button" disabled={busy} onClick={() => void reindex()}>Re-index</button>
          <label className="btn small ghost file-btn">Replace with new version…
            <input type="file" aria-label="Replace with a new version" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void reindex(f); }} />
          </label>
          <button className="btn small ghost danger" type="button" onClick={() => setConfirmDelete(true)}>Delete…</button>
        </div>
      </div>
      {message && <p className="result" role="status">{message}</p>}
      {confirmDelete && (
        <div className="confirm" role="alertdialog" aria-label="Confirm delete document">
          <span>Delete “{doc.title}”, its original file, {chunks.length === 1 ? "its passage and its index entries" : `its ${chunks.length} passages and their index entries`}, and its notes? This cannot be undone.</span>
          <button className="btn small primary danger" type="button" onClick={() => void remove()}>Delete permanently</button>
          <button className="btn small ghost" type="button" onClick={() => setConfirmDelete(false)}>Cancel</button>
        </div>
      )}

      <dl className="facts">
        <dt>Status</dt><dd><span className={`tag ${s.tone}`}>{s.label}</span></dd>
        <dt>Extraction confidence</dt><dd>{doc.extraction_confidence === null ? "—" : `${Math.round(doc.extraction_confidence * 100)}%`}</dd>
        <dt>Original file</dt><dd>{doc.original_filename} · {FORMAT[doc.format]} · {formatBytes(doc.size_bytes)}</dd>
        <dt>Imported</dt><dd>{new Date(doc.imported_at).toLocaleString()}</dd>
        <dt>Last updated</dt><dd>{new Date(doc.updated_at).toLocaleString()}</dd>
        {doc.page_count !== null && <><dt>Pages</dt><dd>{doc.page_count}</dd></>}
        <dt>Passages</dt><dd>{chunks.length}</dd>
        <dt>SHA-256</dt><dd><code title={doc.sha256}>{doc.sha256.slice(0, 16)}…</code></dd>
        <dt>Title from</dt><dd>{{ detected: "the document", filename: "the file name", user: "you" }[doc.title_source]}</dd>
      </dl>
      {doc.problems.length > 0 && (
        <ul className="problems" aria-label="Processing problems">
          {doc.problems.map((p, i) => <li key={i} className={p.level}><span className={`tag ${p.level === "error" ? "danger" : "amber"}`}>{p.level}</span> {p.message}</li>)}
        </ul>
      )}

      <form className="sub-form meta-form" onSubmit={save} aria-label="Source metadata">
        <label className="field">Title<input value={form.title} maxLength={500} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
        <label className="field">Author<input value={form.author} maxLength={500} onChange={(e) => setForm({ ...form, author: e.target.value })} /></label>
        <label className="field">Origin<input value={form.origin} maxLength={2000} onChange={(e) => setForm({ ...form, origin: e.target.value })} /></label>
        <label className="field">Source last updated<input type="date" value={form.source_updated_at} onChange={(e) => setForm({ ...form, source_updated_at: e.target.value })} /></label>
        <label className="field">Collection
          <select value={form.collection_id} onChange={(e) => setForm({ ...form, collection_id: e.target.value })}>
            {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="field wide">Copyright / usage notes<textarea rows={2} maxLength={4000} value={form.usage_notes} onChange={(e) => setForm({ ...form, usage_notes: e.target.value })} /></label>
        <div className="row-actions"><button className="btn small primary" type="submit">Save details</button></div>
      </form>

      <h3>Notes about this source</h3>
      <p className="muted small">Each note is labelled with what it is, so quotations, summaries, your interpretations and inferences never blur together.</p>
      {notes.length > 0 && (
        <ul className="notes">
          {notes.map((n) => (
            <li key={n.id}><span className="tag cyan">{NOTE_KIND[n.kind]}</span> <span className="tag">{n.author === "user" ? "by you" : "by the AI"}</span> {n.text}</li>
          ))}
        </ul>
      )}
      <form className="inline-form" onSubmit={addNote}>
        <label className="field">Kind
          <select value={noteKind} onChange={(e) => setNoteKind(e.target.value as NoteKind)}>
            {(Object.keys(NOTE_KIND) as NoteKind[]).map((k) => <option key={k} value={k}>{NOTE_KIND[k]}</option>)}
          </select>
        </label>
        <label className="field">Note<input value={noteText} maxLength={20000} onChange={(e) => setNoteText(e.target.value)} /></label>
        <button className="btn small" type="submit" disabled={!noteText.trim()}>Add note</button>
      </form>

      <h3>Passages ({chunks.length})</h3>
      <p className="muted small">Exactly what search and the AI see, with where each passage came from in the original.</p>
      <ol className="passages">
        {chunks.map((c) => (
          <li key={c.id}>
            <div className="meta">
              <span>#{c.ordinal + 1}</span>
              {c.page_start !== null && <span>{c.page_start === c.page_end ? `page ${c.page_start}` : `pages ${c.page_start}–${c.page_end}`}</span>}
              {c.heading && <span>§ {c.heading}</span>}
            </div>
            <blockquote className="passage">{c.text}</blockquote>
          </li>
        ))}
      </ol>
    </section>
  );
}

/* ----------------------------------------------------------- semantic index */
function Semantic() {
  const { runtime, version, changed } = useApp();
  const [servers, setServers] = useState<ProviderConfig[]>([]);
  const [choice, setChoice] = useState("");
  const [model, setModel] = useState("");
  const [status, setStatus] = useState<string>("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const configs = (await runtime.store.listProviderConfigs()).filter((c) => c.kind === "openai-compatible" && classifyEndpoint(c.endpoint) !== "internet");
    setServers(configs);
    const id = (await runtime.settings()).embedding_provider_id as string | null;
    setChoice(id ?? "");
    const current = configs.find((c) => c.id === id);
    setModel(typeof current?.options.embedding_model === "string" ? current.options.embedding_model : "");
    const st = await runtime.knowledge.semanticStatus();
    setStatus(st.available ? `On · ${st.indexed} passages have vectors from ${st.key}` : `Off · ${st.reason}`);
  }, [runtime]);

  useEffect(() => {
    void load();
  }, [load, version]);

  const persist = async () => {
    const server = servers.find((s) => s.id === choice);
    if (server) await runtime.saveProvider({ ...server, options: { ...server.options, embedding_model: model.trim() } });
    await runtime.store.setSetting("embedding_provider_id", choice || null);
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    await persist();
    changed();
  };

  // Building uses the choice on screen: it is saved first, so an unsaved choice cannot build with none.
  const build = async () => {
    setBusy(true);
    await persist();
    const r = await runtime.knowledge.embedDocument();
    setBusy(false);
    setStatus(r.state === "indexed" ? `Added vectors for ${r.chunks} passages.` : r.state === "error" ? r.message : r.reason);
    changed();
  };

  return (
    <section className="panel" aria-labelledby="l-semantic">
      <h2 className="section-label" id="l-semantic">Semantic search (optional)</h2>
      <p className="muted">
        Keyword search always works offline. Semantic search also finds passages with similar meaning, using an embedding model on
        a server you run, such as LM Studio. Library text is only sent to servers on this device or your local network, through the same
        network switches and audit log as chat. Nothing is downloaded by the Fortress.
      </p>
      <p className="small" role="status">{status}</p>
      {servers.length === 0 ? <p className="muted small">Add an OpenAI-compatible server in Settings → Providers to use this.</p> : (
        <form className="inline-form" onSubmit={save}>
          <label className="field">Server
            <select value={choice} onChange={(e) => setChoice(e.target.value)}>
              <option value="">Off</option>
              {servers.map((s) => <option key={s.id} value={s.id}>{s.display_name}</option>)}
            </select>
          </label>
          <label className="field">Embedding model<input value={model} placeholder="e.g. text-embedding-nomic-embed-text-v1.5" onChange={(e) => setModel(e.target.value)} disabled={!choice} /></label>
          <button className="btn small" type="submit">Save</button>
          <button className="btn small ghost" type="button" disabled={busy || !choice} onClick={() => void build()}>{busy ? "Building…" : "Build semantic index"}</button>
        </form>
      )}
    </section>
  );
}
