/* Personality configuration: the core identity and agents, versioned, independent of any model. */

import {
  blankPersonality, composePersona, DEFAULT_PERSONALITY_ID, exportPersonality, FIXED_GUARDRAILS, parsePersonalityExport,
  type Personality, type PersonalityDocument, type PersonalityVersion,
} from "@fortress/core";
import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { download, errorText, safeFileName, useApp } from "../context.ts";
import { ToolPermissions } from "./Tools.tsx";

const LISTS: { key: "principles" | "communication" | "influences" | "preferences" | "safety"; label: string; hint: string }[] = [
  { key: "principles", label: "Operating principles", hint: "One per line." },
  { key: "communication", label: "Communication style", hint: "One per line." },
  { key: "influences", label: "Influences", hint: "One per line. The model draws on their spirit; it does not imitate or quote them." },
  { key: "preferences", label: "Your preferences", hint: "One per line, e.g. “Use metric units.”" },
  { key: "safety", label: "Safety, privacy and permission rules", hint: "One per line. Added after the fixed rules below; they cannot remove them." },
];

const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

export function PersonalityView() {
  const { runtime, version, changed } = useApp();
  const [all, setAll] = useState<Personality[]>([]);
  const [activeId, setActiveId] = useState<string>(DEFAULT_PERSONALITY_ID);
  const [selected, setSelected] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [newAgent, setNewAgent] = useState("");

  const load = useCallback(async () => {
    const list = await runtime.store.listPersonalities();
    setAll(list);
    const s = (await runtime.settings()).active_personality_id as string | null;
    const active = s && list.some((p) => p.id === s && p.kind === "core") ? s : (list.find((p) => p.kind === "core")?.id ?? DEFAULT_PERSONALITY_ID);
    setActiveId(active);
    setSelected((cur) => (cur && list.some((p) => p.id === cur) ? cur : active));
  }, [runtime]);

  useEffect(() => {
    void load();
  }, [load, version]);

  const cores = all.filter((p) => p.kind === "core");
  const agents = all.filter((p) => p.kind === "agent");

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setMessage(null);
    try {
      await fn();
      if (done) setMessage(done);
      await load();
      changed();
    } catch (err) {
      setMessage(errorText(err));
    }
  };

  const importFile = async (file: File) =>
    run(async () => {
      const parsed = parsePersonalityExport(await file.text());
      const p = await runtime.personalities.create(parsed.kind, parsed.document, parsed.kind === "agent" ? activeId : null, `Imported from ${file.name}`);
      setSelected(p.id);
    }, "Imported as a new personality.");

  return (
    <div className="stack personality">
      <section className="panel" aria-labelledby="p-active">
        <h2 className="section-label" id="p-active">Active personality</h2>
        <p className="muted">
          The personality is stored here, separate from any AI model: changing models keeps it, and editing it changes no provider. It is a
          simulated identity; the fixed rules below keep it honest about that.
        </p>
        <div className="inline-form">
          <label className="field">Core personality used in conversations
            <select value={activeId} onChange={(e) => void run(() => runtime.store.setSetting("active_personality_id", e.target.value))}>
              {cores.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="btn small file-btn">Import a personality…
            <input type="file" accept=".json,application/json" aria-label="Import personality file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importFile(f); }} />
          </label>
        </div>
        {message && <p className="result" role="status">{message}</p>}
      </section>

      <div className="lib-grid">
        <section className="panel collections" aria-labelledby="p-list">
          <h2 className="section-label" id="p-list">Personalities</h2>
          <h3 className="small-head">Core</h3>
          <ul className="col-list">
            {cores.map((p) => (
              <li key={p.id}><button type="button" className={`col${p.id === selected ? " active" : ""}`} aria-current={p.id === selected} onClick={() => setSelected(p.id)}>
                <span className="t">{p.name}</span>{p.id === activeId && <span className="tag ok">active</span>}
              </button></li>
            ))}
          </ul>
          <h3 className="small-head">Agents</h3>
          <p className="muted small">Agents inherit the active core identity and add their own role. Choose one per conversation in Command.</p>
          <ul className="col-list">
            {agents.map((p) => (
              <li key={p.id}><button type="button" className={`col${p.id === selected ? " active" : ""}`} aria-current={p.id === selected} onClick={() => setSelected(p.id)}>
                <span className="t">{p.name}</span>
              </button></li>
            ))}
          </ul>
          {agents.length === 0 && <p className="muted small">No agents yet.</p>}
          <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void run(async () => { const p = await runtime.personalities.create("agent", blankPersonality(newAgent.trim()), activeId); setSelected(p.id); setNewAgent(""); }, "Agent created."); }}>
            <label className="field">New agent<input value={newAgent} maxLength={100} onChange={(e) => setNewAgent(e.target.value)} /></label>
            <button className="btn small" type="submit" disabled={!newAgent.trim()}>Create</button>
          </form>
        </section>
        {selected && (
          <div className="stack-col">
            <Editor key={selected} id={selected} activeId={activeId} onSelect={setSelected} run={run} />
            <ToolPermissions key={`tools-${selected}`} agentId={selected} name={all.find((p) => p.id === selected)?.name ?? "this personality"} />
          </div>
        )}
      </div>
    </div>
  );
}

function Editor({ id, activeId, onSelect, run }: { id: string; activeId: string; onSelect: (id: string) => void; run: (fn: () => Promise<unknown>, done?: string) => Promise<void> }) {
  const { runtime, version } = useApp();
  const [personality, setPersonality] = useState<Personality | null>(null);
  const [doc, setDoc] = useState<PersonalityDocument | null>(null);
  const [base, setBase] = useState<PersonalityDocument | null>(null);
  const [versions, setVersions] = useState<PersonalityVersion[]>([]);
  const [text, setText] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = useCallback(async () => {
    const loaded = await runtime.personalities.load(id);
    setPersonality(loaded.personality);
    setDoc(structuredClone(loaded.document));
    setText(Object.fromEntries(LISTS.map((l) => [l.key, loaded.document[l.key].join("\n")])));
    setVersions(await runtime.store.listPersonalityVersions(id));
    setBase(loaded.personality.kind === "agent" && loaded.personality.base_id ? (await runtime.personalities.load(loaded.personality.base_id)).document : null);
  }, [runtime, id]);

  useEffect(() => {
    void load().catch(() => setPersonality(null));
  }, [load, version]);

  const current = useMemo<PersonalityDocument | null>(
    () => (doc ? { ...doc, ...Object.fromEntries(LISTS.map((l) => [l.key, lines(text[l.key] ?? "")])) } : null),
    [doc, text],
  );
  const preview = useMemo(() => {
    if (!current || !personality) return null;
    return personality.kind === "agent" && base ? composePersona(base, current) : composePersona(current);
  }, [current, personality, base]);

  if (!personality || !doc || !current) return <section className="panel"><p className="muted">Loading…</p></section>;
  const isAgent = personality.kind === "agent";

  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await runtime.personalities.save(id, current, note);
      setNote("");
      await load();
    }, "Saved as a new version. The next reply uses it.");
  };

  return (
    <section className="panel editor" aria-labelledby="p-edit">
      <div className="col-head">
        <div>
          <h2 className="section-label" id="p-edit">{personality.name}</h2>
          <p className="muted small">{isAgent ? "Agent · inherits the core identity" : "Core personality"} · version {personality.active_version}</p>
        </div>
        <div className="row-actions">
          <button className="btn small ghost" type="button" onClick={() => download(exportPersonality(personality.kind, current), `${safeFileName(personality.name)}.personality.json`, "application/json")}>Export</button>
          {!isAgent && <button className="btn small ghost" type="button" onClick={() => void run(async () => { const p = await runtime.personalities.create("core", { ...current, name: `${current.name} (copy)` }, null, `Copied from ${personality.name}`); onSelect(p.id); }, "Copied.")}>Duplicate</button>}
          {id !== activeId && <button className="btn small ghost danger" type="button" onClick={() => setConfirmDelete(true)}>Delete…</button>}
        </div>
      </div>
      {confirmDelete && (
        <div className="confirm" role="alertdialog" aria-label="Confirm delete personality">
          <span>Delete “{personality.name}” and all {versions.length} of its versions?{isAgent ? " Its agent memories are deleted too." : ""} This cannot be undone. Export it first to keep a copy.</span>
          <button className="btn small primary danger" type="button" onClick={() => void run(async () => { await runtime.personalities.remove(id); onSelect(activeId); }, "Deleted.")}>Delete permanently</button>
          <button className="btn small ghost" type="button" onClick={() => setConfirmDelete(false)}>Cancel</button>
        </div>
      )}

      <form className="sub-form" onSubmit={save} aria-label="Personality editor">
        <label className="field">Name<input value={doc.name} maxLength={100} onChange={(e) => setDoc({ ...doc, name: e.target.value })} /></label>
        <label className="field">{isAgent ? "Role" : "Core identity"}
          <textarea rows={5} maxLength={8000} value={doc.identity} onChange={(e) => setDoc({ ...doc, identity: e.target.value })} />
        </label>
        {LISTS.map((l) => (
          <label key={l.key} className="field">{l.label} <span className="hint">{l.hint}</span>
            <textarea rows={Math.min(8, Math.max(2, (text[l.key] ?? "").split("\n").length + 1))} value={text[l.key] ?? ""} onChange={(e) => setText({ ...text, [l.key]: e.target.value })} />
          </label>
        ))}
        <fieldset className="field-group">
          <legend>Progression personality</legend>
          <label className="check"><input type="checkbox" checked={doc.progression.enabled} onChange={(e) => setDoc({ ...doc, progression: { ...doc.progression, enabled: e.target.checked } })} /> Use a system-inspired progression voice (quests, status reports)</label>
          <textarea aria-label="Progression instructions" rows={3} maxLength={4000} value={doc.progression.instructions} onChange={(e) => setDoc({ ...doc, progression: { ...doc.progression, instructions: e.target.value } })} />
        </fieldset>
        <fieldset className="field-group">
          <legend>Domain behaviour</legend>
          <p className="hint">Used when a conversation's library is set to one collection with the same name.</p>
          {doc.domains.map((d, i) => (
            <div key={i} className="domain-row">
              <input aria-label={`Domain ${i + 1} name`} value={d.name} maxLength={100} onChange={(e) => setDoc({ ...doc, domains: doc.domains.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
              <textarea aria-label={`Domain ${i + 1} instructions`} rows={2} maxLength={4000} value={d.instructions} onChange={(e) => setDoc({ ...doc, domains: doc.domains.map((x, j) => (j === i ? { ...x, instructions: e.target.value } : x)) })} />
              <button className="btn small ghost" type="button" aria-label={`Remove domain ${d.name || i + 1}`} onClick={() => setDoc({ ...doc, domains: doc.domains.filter((_, j) => j !== i) })}>Remove</button>
            </div>
          ))}
          <button className="btn small ghost" type="button" onClick={() => setDoc({ ...doc, domains: [...doc.domains, { name: "", instructions: "" }] })}>Add domain</button>
        </fieldset>
        <div className="fixed-rules" aria-label="Fixed rules">
          <strong>Fixed rules</strong> <span className="hint">Always first, in every personality and agent. Not editable.</span>
          <ol>{FIXED_GUARDRAILS.map((g) => <li key={g}>{g}</li>)}</ol>
        </div>
        <div className="inline-form">
          <label className="field">Version note <span className="hint">Optional: what changed</span><input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></label>
          <button className="btn small primary" type="submit" disabled={!doc.name.trim()}>Save as version {Math.max(0, ...versions.map((v) => v.version)) + 1}</button>
        </div>
      </form>

      {preview && (
        <details className="preview">
          <summary>Preview what the model receives</summary>
          <pre>{[preview.system_prompt, "Rules:\n" + preview.guardrails.map((g) => "- " + g).join("\n"), preview.agentInstructions ? "Current role instructions:\n" + preview.agentInstructions : ""].filter(Boolean).join("\n\n")}</pre>
        </details>
      )}

      <h3>Version history</h3>
      <ol className="versions" aria-label="Version history">
        {versions.map((v) => (
          <li key={v.version}>
            <span>Version {v.version}</span>
            <span className="muted small">{new Date(v.created_at).toLocaleString()}{v.note ? ` · ${v.note}` : ""}</span>
            {v.version === personality.active_version
              ? <span className="tag ok">current</span>
              : <button className="btn small ghost" type="button" onClick={() => void run(() => runtime.personalities.restore(id, v.version), `Version ${v.version} restored as a new version.`)}>Restore</button>}
          </li>
        ))}
      </ol>
    </section>
  );
}
