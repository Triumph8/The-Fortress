/* Knowledge Library on the iPhone: search, collections, import through the system file picker with
   per-file processing status, documents, source inspection and notes, and the optional semantic
   index (on this iPhone with iOS's own sentence embedding, or a local server). Files are read and
   indexed on this iPhone. */
import {
  type Chunk, classifyEndpoint, type Collection, type ImportOutcome, type LibraryDocument, type NoteKind, type ProviderConfig,
  type SearchResponse, type SourceNote,
} from "@fortress/core";
import { SUPPORTED_DESCRIPTION } from "@fortress/ingest";
import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { errorText, fileStamp, formatBytes, formatWhen, safeFileName, useApp } from "../context.ts";
import { type ContextualLanguage, contextualCode, contextualId, type EmbeddingLanguage, languageName, ON_DEVICE_PREFIX } from "../embeddings.ts";
import { Button, Choice, Confirm, Fact, Field, Muted, Notice, Panel, Passage, SectionLabel, Tag, styles as kit } from "../ui/kit.tsx";
import { color, font } from "../ui/theme.ts";

const STATUS: Record<LibraryDocument["status"], { label: string; tone: "ok" | "amber" | undefined }> = {
  indexed: { label: "Indexed", tone: "ok" },
  partial: { label: "Partly indexed", tone: "amber" },
  needs_ocr: { label: "Needs OCR", tone: "amber" },
  failed: { label: "Not indexed", tone: undefined },
};
const FORMAT: Record<LibraryDocument["format"], string> = { txt: "Text", markdown: "Markdown", html: "HTML", docx: "Word", epub: "EPUB", pdf: "PDF", image: "Image" };
const NOTE_KIND: Record<NoteKind, string> = { quotation: "Direct quotation", summary: "Summary of the source", interpretation: "Interpretation", inference: "Inference" };

export function LibraryScreen() {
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

  const collection = collections.find((c) => c.id === selected);
  return (
    <ScrollView style={kit.fill} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      {docId ? (
        <Inspector id={docId} collections={collections} onClose={() => setDocId(null)} reload={load} />
      ) : (
        <>
          <Search collections={collections} onOpen={setDocId} />
          <Collections collections={collections} counts={counts} selected={selected} onSelect={setSelected} reload={load} />
          {collection && <CollectionDetail key={collection.id} collection={collection} onOpen={setDocId} reload={load} />}
          <Semantic />
        </>
      )}
    </ScrollView>
  );
}

/* ------------------------------------------------------------------ search */
function Search({ collections, onOpen }: { collections: Collection[]; onOpen: (docId: string) => void }) {
  const { runtime } = useApp();
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState("all");
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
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
    <Panel label="Search the library">
      <SectionLabel>Search the library</SectionLabel>
      <TextInput
        accessibilityLabel="Search words" placeholder={"Words or a \"quoted phrase\"…"} placeholderTextColor={color.muted} value={query}
        onChangeText={setQuery} onSubmitEditing={() => query.trim() && void run()} returnKeyType="search" style={[kit.input, s.gap]} autoCapitalize="none"
      />
      <Choice label="Search in" value={scope} options={[{ value: "all", label: "All collections" }, ...collections.map((c) => ({ value: c.id, label: c.name }))]} onChange={setScope} />
      <Button small tone="primary" title="Search" disabled={!query.trim()} onPress={() => void run()} />
      {error ? <Notice>{error}</Notice> : null}
      {result && (
        <View accessibilityLabel="Search results" style={s.gap}>
          <Muted small>
            {`${result.hits.length} passage${result.hits.length === 1 ? "" : "s"} found · ${result.mode === "hybrid" ? "keyword + semantic" : "keyword search"}`}
            {!result.semantic.available ? ` · Semantic search unavailable: ${result.semantic.reason}` : ""}
          </Muted>
          {result.hits.map((h) => (
            <View key={h.chunk.id} style={s.item}>
              <View style={kit.row}>
                <Text style={s.rank}>{`[${h.rank}]`}</Text>
                <Button small tone="ghost" title={h.citation} label={`Open ${h.citation}`} onPress={() => onOpen(h.document.id)} />
                {h.sources.map((x) => <Tag key={x}>{x}</Tag>)}
              </View>
              <Passage>{h.chunk.text}</Passage>
            </View>
          ))}
        </View>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------- collections */
function Collections(props: { collections: Collection[]; counts: Record<string, number>; selected: string | null; onSelect: (id: string) => void; reload: () => Promise<void> }) {
  const { runtime, changed } = useApp();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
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
    <Panel label="Collections">
      <SectionLabel>Collections</SectionLabel>
      {props.collections.length === 0
        ? <Muted>No collections. Create one to start.</Muted>
        : <Choice label="Open" value={props.selected ?? ""} options={props.collections.map((c) => ({ value: c.id, label: `${c.name} · ${props.counts[c.id] ?? 0}` }))} onChange={props.onSelect} />}
      <Field label="New collection" value={name} maxLength={100} onChangeText={setName} autoCapitalize="words" />
      <Button small title="Create" label="Create collection" disabled={!name.trim()} onPress={() => void create()} />
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </Panel>
  );
}

type ImportRow = { name: string; state: "waiting" | "working" | "done"; outcome?: ImportOutcome; error?: string };

function CollectionDetail({ collection, onOpen, reload }: { collection: Collection; onOpen: (id: string) => void; reload: () => Promise<void> }) {
  const { runtime, version, changed } = useApp();
  const [docs, setDocs] = useState<LibraryDocument[]>([]);
  const [editing, setEditing] = useState<{ name: string; description: string } | null>(null);
  const [origin, setOrigin] = useState("");
  const [usage, setUsage] = useState("");
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [filter, setFilter] = useState<"all" | "attention">("all");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void runtime.store.listDocuments(collection.id).then(setDocs);
  }, [runtime, collection.id, version]);

  const importFiles = async () => {
    setError(null);
    if (!runtime.files) return setError("Choosing files is not available in this build.");
    let files;
    try {
      files = await runtime.files.pick({ multiple: true });
    } catch (err) {
      return setError(errorText(err));
    }
    if (!files?.length) return;
    setBusy(true);
    setRows(files.map((f) => ({ name: f.name, state: "waiting" })));
    for (let i = 0; i < files.length; i++) {
      const f = files[i]!;
      setRows((r) => r.map((x, j) => (j === i ? { ...x, state: "working" } : x)));
      let row: ImportRow;
      try {
        const outcome = await runtime.knowledge.importFile(collection.id, f, { origin, usage_notes: usage });
        row = { name: f.name, state: "done", outcome };
      } catch (err) {
        row = { name: f.name, state: "done", error: errorText(err) };
      }
      setRows((r) => r.map((x, j) => (j === i ? row : x)));
    }
    setBusy(false);
    setDocs(await runtime.store.listDocuments(collection.id));
    await reload();
    changed();
  };

  const save = async () => {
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
    await reload();
    changed();
  };

  const exportIt = async () => {
    try {
      if (!runtime.files) throw new Error("Sharing is not available in this build.");
      await runtime.files.share(await runtime.exportCollection(collection.id), `${safeFileName(collection.name)}-${fileStamp()}.fortress`, "application/zip");
    } catch (err) {
      setError(errorText(err));
    }
  };

  const attention = docs.filter((d) => d.status !== "indexed" || d.problems.length > 0);
  const shown = filter === "all" ? docs : attention;

  return (
    <Panel label={`Collection ${collection.name}`}>
      {editing ? (
        <View accessibilityLabel="Edit collection">
          <Field label="Name" value={editing.name} maxLength={100} onChangeText={(name) => setEditing({ ...editing, name })} autoCapitalize="words" />
          <Field label="Description" value={editing.description} maxLength={2000} multiline onChangeText={(description) => setEditing({ ...editing, description })} autoCapitalize="sentences" />
          <View style={kit.row}>
            <Button small tone="primary" title="Save" onPress={() => void save()} />
            <Button small tone="ghost" title="Cancel" onPress={() => setEditing(null)} />
          </View>
        </View>
      ) : (
        <>
          <SectionLabel>{collection.name}</SectionLabel>
          {collection.description ? <Muted small>{collection.description}</Muted> : null}
          <View style={kit.row}>
            <Button small tone="ghost" title="Rename / edit" onPress={() => setEditing({ name: collection.name, description: collection.description })} />
            <Button small tone="ghost" title="Export" label="Export collection" onPress={() => void exportIt()} />
            <Confirm
              title="Delete…" label="Delete collection" confirm="Delete permanently"
              warning={`Delete “${collection.name}” with its ${docs.length} document${docs.length === 1 ? "" : "s"}, their original files, passages, index entries and notes? This cannot be undone. Export it first to keep a copy.`}
              onConfirm={remove}
            />
          </View>
        </>
      )}
      {error ? <Notice>{error}</Notice> : null}

      <View style={s.box} accessibilityLabel="Document import">
        <Text style={kit.fieldLabel}>Import documents</Text>
        <Muted small>{`Supported: ${SUPPORTED_DESCRIPTION}. Files are read and indexed on this iPhone; the original is kept.`}</Muted>
        <Field label="Origin" hint="Where these came from (optional)" value={origin} maxLength={2000} onChangeText={setOrigin} />
        <Field label="Copyright / usage notes" hint="Optional" value={usage} maxLength={4000} onChangeText={setUsage} />
        <Button small tone="primary" title="Choose files…" label="Choose files to import" disabled={busy} onPress={() => void importFiles()} />
        {rows.length > 0 && <ImportStatus rows={rows} onOpen={onOpen} />}
      </View>

      <Choice label="Documents" value={filter} onChange={setFilter}
        options={[{ value: "all", label: `All · ${docs.length}` }, { value: "attention", label: `Needs attention · ${attention.length}` }]} />
      {shown.length === 0 ? <Muted>{docs.length ? "Nothing needs attention." : "No documents in this collection yet."}</Muted> : (
        <View accessibilityLabel="Document list">
          {shown.map((d) => (
            <View key={d.id} style={s.item}>
              <Button small tone="ghost" title={d.title} label={`Inspect ${d.title}`} onPress={() => onOpen(d.id)} />
              <Muted small>{[FORMAT[d.format], d.author, d.page_count !== null ? `${d.page_count} pages` : "", formatWhen(d.imported_at)].filter(Boolean).join(" · ")}</Muted>
              <View style={kit.row}>
                <Tag tone={STATUS[d.status].tone}>{STATUS[d.status].label}</Tag>
                {d.problems.length > 0 && <Tag tone="amber">{`${d.problems.length} note${d.problems.length === 1 ? "" : "s"}`}</Tag>}
              </View>
            </View>
          ))}
        </View>
      )}
    </Panel>
  );
}

function ImportStatus({ rows, onOpen }: { rows: ImportRow[]; onOpen: (id: string) => void }) {
  const done = rows.filter((r) => r.state === "done").length;
  return (
    <View accessibilityLabel="Processing status" style={s.gap}>
      <Muted small>{done < rows.length ? `Processing ${done + 1} of ${rows.length}…` : `Finished ${rows.length} file${rows.length === 1 ? "" : "s"}.`}</Muted>
      {rows.map((r, i) => {
        const o = r.outcome;
        let tag = <Tag>Waiting</Tag>;
        let text = "";
        if (r.state === "working") tag = <Tag tone="cyan">Reading…</Tag>;
        if (r.error) [tag, text] = [<Tag>Error</Tag>, r.error];
        if (o?.kind === "rejected") [tag, text] = [<Tag>Not imported</Tag>, o.message];
        if (o?.kind === "duplicate") [tag, text] = [<Tag tone="amber">Duplicate</Tag>, o.message];
        if (o?.kind === "imported") {
          const st = STATUS[o.document.status];
          tag = <Tag tone={st.tone}>{st.label}</Tag>;
          const semantic = o.semantic.state === "indexed" ? "semantic index updated" : o.semantic.state === "error" ? o.semantic.message : "keyword index only";
          text = [`${o.chunks} passage${o.chunks === 1 ? "" : "s"}`, semantic, ...o.document.problems.map((p) => p.message)].join(" · ");
        }
        return (
          <View key={i} style={s.item} accessibilityLabel={`Import ${r.name}`}>
            <View style={kit.row}><Text style={s.file}>{r.name}</Text>{tag}</View>
            {text ? <Muted small>{text}</Muted> : null}
            {o?.kind === "imported" && <Button small tone="ghost" title="Inspect" label={`Inspect imported ${o.document.title}`} onPress={() => onOpen(o.document.id)} />}
          </View>
        );
      })}
    </View>
  );
}

/* --------------------------------------------------------- source inspection */
function Inspector({ id, collections, onClose, reload }: { id: string; collections: Collection[]; onClose: () => void; reload: () => Promise<void> }) {
  const { runtime, version, changed } = useApp();
  const [doc, setDoc] = useState<LibraryDocument | null | undefined>(undefined);
  const [chunks, setChunks] = useState<Chunk[]>([]);
  const [notes, setNotes] = useState<SourceNote[]>([]);
  const [form, setForm] = useState({ title: "", author: "", origin: "", usage_notes: "", collection_id: "", source_updated_at: "" });
  const [noteKind, setNoteKind] = useState<NoteKind>("interpretation");
  const [noteText, setNoteText] = useState("");
  const [message, setMessage] = useState<string | null>(null);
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

  if (doc === undefined) return <Panel><Muted>Loading…</Muted></Panel>;
  if (doc === null) return <Panel><Muted>This document no longer exists.</Muted><Button small title="Back" onPress={onClose} /></Panel>;

  const save = async () => {
    try {
      const date = form.source_updated_at.trim();
      if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Write the date as YYYY-MM-DD, or leave it empty.");
      await runtime.knowledge.editDocument(doc.id, {
        ...(form.title !== doc.title ? { title: form.title } : {}),
        ...(form.author !== doc.author ? { author: form.author } : {}),
        origin: form.origin, usage_notes: form.usage_notes, collection_id: form.collection_id,
        source_updated_at: date ? new Date(date + "T00:00:00Z").toISOString() : null,
      });
      setMessage("Saved.");
      await load();
      await reload();
      changed();
    } catch (err) {
      setMessage(errorText(err));
    }
  };

  const reindex = async (replace: boolean) => {
    setMessage(null);
    let file;
    if (replace) {
      if (!runtime.files) return setMessage("Choosing files is not available in this build.");
      file = (await runtime.files.pick({ multiple: false }))?.[0];
      if (!file) return;
    }
    setBusy(true);
    try {
      const r = await runtime.knowledge.reindex(doc.id, file);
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
    try {
      const bytes = await runtime.store.getDocumentFile(doc.id);
      if (!bytes) return setMessage("The original file is missing.");
      if (!runtime.files) throw new Error("Sharing is not available in this build.");
      await runtime.files.share(bytes, doc.original_filename, doc.media_type || "application/octet-stream");
    } catch (err) {
      setMessage(errorText(err));
    }
  };

  const addNote = async () => {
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

  const st = STATUS[doc.status];
  return (
    <Panel label="Document inspector">
      <Button small tone="ghost" title="← Back to collection" onPress={onClose} />
      <SectionLabel>{doc.title}</SectionLabel>
      <View style={kit.row}>
        <Button small tone="ghost" title="Share original" onPress={() => void original()} />
        <Button small tone="ghost" title="Re-index" disabled={busy} onPress={() => void reindex(false)} />
        <Button small tone="ghost" title="Replace with new version…" disabled={busy} onPress={() => void reindex(true)} />
        <Confirm
          title="Delete…" label="Delete document" confirm="Delete permanently"
          warning={`Delete “${doc.title}”, its original file, ${chunks.length === 1 ? "its passage and its index entries" : `its ${chunks.length} passages and their index entries`}, and its notes? This cannot be undone.`}
          onConfirm={remove}
        />
      </View>
      {message ? <Notice>{message}</Notice> : null}

      <View accessibilityLabel="Document facts">
        <Fact label="Status">{st.label}</Fact>
        <Fact label="Extraction confidence">{doc.extraction_confidence === null ? "—" : `${Math.round(doc.extraction_confidence * 100)}%`}</Fact>
        <Fact label="Original file">{`${doc.original_filename} · ${FORMAT[doc.format]} · ${formatBytes(doc.size_bytes)}`}</Fact>
        <Fact label="Imported">{new Date(doc.imported_at).toLocaleString()}</Fact>
        <Fact label="Last updated">{new Date(doc.updated_at).toLocaleString()}</Fact>
        {doc.page_count !== null && <Fact label="Pages">{String(doc.page_count)}</Fact>}
        <Fact label="Passages">{String(chunks.length)}</Fact>
        <Fact label="SHA-256">{`${doc.sha256.slice(0, 16)}…`}</Fact>
        <Fact label="Title from">{{ detected: "the document", filename: "the file name", user: "you" }[doc.title_source]}</Fact>
      </View>
      {doc.problems.length > 0 && (
        <View accessibilityLabel="Processing problems" style={s.gap}>
          {doc.problems.map((p, i) => <Muted key={i} small>{`${p.level === "error" ? "Error" : "Warning"}: ${p.message}`}</Muted>)}
        </View>
      )}

      <View style={s.box} accessibilityLabel="Source metadata">
        <Field label="Title" value={form.title} maxLength={500} onChangeText={(title) => setForm({ ...form, title })} autoCapitalize="sentences" />
        <Field label="Author" value={form.author} maxLength={500} onChangeText={(author) => setForm({ ...form, author })} autoCapitalize="words" />
        <Field label="Origin" value={form.origin} maxLength={2000} onChangeText={(o) => setForm({ ...form, origin: o })} />
        <Field label="Source last updated" hint="YYYY-MM-DD" value={form.source_updated_at} maxLength={10} keyboardType="numbers-and-punctuation" onChangeText={(v) => setForm({ ...form, source_updated_at: v })} />
        <Choice label="Collection" value={form.collection_id} options={collections.map((c) => ({ value: c.id, label: c.name }))} onChange={(v) => setForm({ ...form, collection_id: v })} />
        <Field label="Copyright / usage notes" value={form.usage_notes} maxLength={4000} multiline onChangeText={(v) => setForm({ ...form, usage_notes: v })} />
        <Button small tone="primary" title="Save details" onPress={() => void save()} />
      </View>

      <View style={s.box}>
        <Text style={kit.fieldLabel}>Notes about this source</Text>
        <Muted small>Each note is labelled with what it is, so quotations, summaries, your interpretations and inferences never blur together.</Muted>
        {notes.map((n) => (
          <View key={n.id} style={s.item}>
            <View style={kit.row}><Tag tone="cyan">{NOTE_KIND[n.kind]}</Tag><Tag>{n.author === "user" ? "by you" : "by the AI"}</Tag></View>
            <Text style={s.body} selectable>{n.text}</Text>
          </View>
        ))}
        <Choice label="Kind" value={noteKind} options={(Object.keys(NOTE_KIND) as NoteKind[]).map((k) => ({ value: k, label: NOTE_KIND[k] }))} onChange={setNoteKind} />
        <Field label="Note" value={noteText} maxLength={20000} multiline onChangeText={setNoteText} autoCapitalize="sentences" autoCorrect />
        <Button small title="Add note" disabled={!noteText.trim()} onPress={() => void addNote()} />
      </View>

      <View style={s.box} accessibilityLabel="Passages">
        <Text style={kit.fieldLabel}>{`Passages (${chunks.length})`}</Text>
        <Muted small>Exactly what search and the AI see, with where each passage came from in the original.</Muted>
        {chunks.map((c) => (
          <View key={c.id} style={s.item}>
            <Muted small>{[`#${c.ordinal + 1}`, c.page_start !== null ? (c.page_start === c.page_end ? `page ${c.page_start}` : `pages ${c.page_start}–${c.page_end}`) : "", c.heading ? `§ ${c.heading}` : ""].filter(Boolean).join(" · ")}</Muted>
            <Passage>{c.text}</Passage>
          </View>
        ))}
      </View>
    </Panel>
  );
}

/* ----------------------------------------------------------- semantic index */
function Semantic() {
  const { runtime, version, changed } = useApp();
  const [servers, setServers] = useState<ProviderConfig[]>([]);
  const [languages, setLanguages] = useState<EmbeddingLanguage[]>([]);
  const [contextual, setContextual] = useState<ContextualLanguage[]>([]);
  const [choice, setChoice] = useState("");
  const [model, setModel] = useState("");
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<string | null>(null); // the last build, kept apart so a reload does not hide it
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const configs = (await runtime.store.listProviderConfigs()).filter((c) => c.kind === "openai-compatible" && classifyEndpoint(c.endpoint) !== "internet");
    setServers(configs);
    setLanguages(runtime.embeddings ? await runtime.embeddings.languages().catch(() => []) : []);
    setContextual(runtime.embeddings ? await runtime.embeddings.contextualLanguages().catch(() => []) : []);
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
    const server = servers.find((x) => x.id === choice);
    if (server) await runtime.saveProvider({ ...server, options: { ...server.options, embedding_model: model.trim() } });
    await runtime.store.setSetting("embedding_provider_id", choice || null);
  };
  const save = async () => {
    await persist();
    changed();
  };

  // Building uses the choice on screen: it is saved first, so an unsaved choice cannot build with none.
  const build = async () => {
    setBusy(true);
    setResult(null);
    await persist();
    const r = await runtime.knowledge.embedDocument();
    setBusy(false);
    setResult(r.state === "indexed" ? `Added vectors for ${r.chunks} passage${r.chunks === 1 ? "" : "s"}.` : r.state === "error" ? r.message : r.reason);
    changed();
  };

  // Apple's contextual embedding (D20): English, and any other language whose files iOS already has.
  const offered = contextual.filter((l) => l.assets || l.code === "en");
  const ctxCode = contextualCode(choice);
  const ctxLang = ctxCode === null ? null : contextual.find((l) => l.code === ctxCode) ?? null;
  const needsDownload = ctxLang !== null && !ctxLang.assets;
  const download = async () => {
    if (!ctxLang) return;
    setBusy(true);
    setResult(null);
    await persist(); // the choice on screen, so the reload that follows keeps it
    const r = await runtime.requestEmbeddingAssets(ctxLang.code);
    setBusy(false);
    const name = languageName(ctxLang.code);
    setResult(!r.ok ? r.message : r.available ? `Apple's ${name} embedding is on this iPhone. Tap Build semantic index.` : `iOS reported that Apple has no ${name} embedding to download.`);
    changed();
  };
  const options = [
    { value: "", label: "Off" },
    ...languages.map((l) => ({ value: `${ON_DEVICE_PREFIX}${l.code}`, label: `On this iPhone · ${languageName(l.code)}` })),
    ...offered.map((l) => ({ value: contextualId(l.code), label: `On this iPhone · ${languageName(l.code)} (Apple contextual)` })),
    ...servers.map((x) => ({ value: x.id, label: x.display_name })),
  ];
  const server = servers.some((x) => x.id === choice);
  return (
    <Panel label="Semantic search">
      <SectionLabel>Semantic search (optional)</SectionLabel>
      <Muted small>
        Keyword search always works offline. Semantic search also finds passages with similar meaning. On this iPhone it uses a sentence
        embedding built into iOS, if iOS has one, or Apple's contextual embedding, whose files iOS downloads from Apple once when you ask
        (Internet must be on). Either way no library text leaves the phone; passages in other languages are still found by keywords. Or
        use an embedding model on a server you run, such as LM Studio: library text is then only sent to servers on your local network,
        through the same network switches and audit log as chat.
      </Muted>
      <Text style={s.body} accessibilityLabel="Semantic search status">{status}</Text>
      {result ? <Text style={s.body} accessibilityLabel="Semantic index result">{result}</Text> : null}
      {options.length === 1 ? (
        <Muted small>
          {runtime.embeddings
            ? "iOS on this iPhone has no built-in sentence embedding, and the app does not download one."
            : "This build has no on-device embeddings."}{" "}
          To use semantic search, add an OpenAI-compatible server on your network (such as LM Studio) in Settings → AI providers.
        </Muted>
      ) : (
        <>
          <Choice label="Semantic index from" value={choice} options={options} onChange={setChoice} />
          {server ? <Field label="Embedding model" placeholder="e.g. text-embedding-nomic-embed-text-v1.5" value={model} onChangeText={setModel} /> : null}
          {needsDownload && ctxLang ? (
            <>
              <Muted small>Apple's {languageName(ctxLang.code)} embedding is not on this iPhone yet.</Muted>
              <Confirm
                title={busy ? "Downloading…" : `Download Apple's ${languageName(ctxLang.code)} embedding…`}
                label={`Download Apple's ${languageName(ctxLang.code)} embedding`}
                confirm="Download"
                warning={`iOS will download this embedding from Apple; iOS decides its size and makes the download itself, so the audit log records your request and the result, not the addresses. Internet must be on in Settings → Network. Your library text is not sent anywhere.`}
                onConfirm={download}
              />
            </>
          ) : null}
          <View style={kit.row}>
            <Button small title="Save" label="Save semantic search" onPress={() => void save()} />
            <Button small tone="ghost" title={busy ? "Working…" : "Build semantic index"} disabled={busy || !choice || needsDownload} onPress={() => void build()} />
          </View>
        </>
      )}
    </Panel>
  );
}

const s = StyleSheet.create({
  pad: { padding: 12, paddingBottom: 40 },
  gap: { marginTop: 8, gap: 6 },
  box: { gap: 4, paddingTop: 10, marginTop: 10, borderTopWidth: 1, borderTopColor: color.line },
  item: { gap: 4, paddingVertical: 6, borderTopWidth: 1, borderTopColor: color.line },
  rank: { ...font.small, color: color.cyan, fontWeight: "600" },
  file: { ...font.small, color: color.ice, fontWeight: "600" },
  body: { ...font.small, color: color.text },
});
