import {
  type AuditEvent, type BundleData, classifyEndpoint, type ImportCounts, LegacyImportError, type LegacyNote, type MergeStrategy, NETWORK_SETTINGS, PROGRESSION_SETTING,
  type Settings,
} from "@fortress/core";
import { BundleReadError } from "@fortress/storage-web";
import { type FormEvent, useEffect, useState } from "react";
import { download, errorText, fileStamp, useApp } from "../context.ts";
import type { ProviderView } from "../runtime.ts";
import { ToolServers } from "./ToolServers.tsx";

export function SettingsView() {
  return (
    <div className="stack">
      <General />
      <Network />
      <Providers />
      <ToolServers />
      <Data />
      <Audit />
    </div>
  );
}

function useSettings() {
  const { runtime, version, changed } = useApp();
  const [settings, setSettings] = useState<Settings | null>(null);
  useEffect(() => {
    void runtime.settings().then(setSettings);
  }, [runtime, version]);
  const set = async (key: string, value: unknown) => {
    await runtime.store.setSetting(key, value);
    changed();
  };
  return { settings, set };
}

/* ------------------------------------------------------------------ general */
function General() {
  const { settings, set } = useSettings();
  const [name, setName] = useState("");
  useEffect(() => setName(String(settings?.user_display_name ?? "")), [settings]);
  if (!settings) return null;
  return (
    <section className="panel" aria-labelledby="s-general">
      <h2 className="section-label" id="s-general">General</h2>
      <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void set("user_display_name", name.trim()); }}>
        <label className="field">
          Your name <span className="hint">Shared with the model so it can address you. Leave empty to omit.</span>
          <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        </label>
        <button className="btn small" type="submit" disabled={name.trim() === settings.user_display_name}>Save name</button>
      </form>
      <label className="check">
        <input type="checkbox" checked={settings.reduce_motion === true} onChange={(e) => void set("reduce_motion", e.target.checked)} />
        Reduce motion
      </label>
      <label className="switch">
        <input type="checkbox" role="switch" checked={settings[PROGRESSION_SETTING] === true} onChange={(e) => void set(PROGRESSION_SETTING, e.target.checked)} />
        <span><strong>Progress tracking</strong><span className="hint">Tracks, skills and quests for anything you choose, and System sessions in Command where the Fortress acts as your guide. Off by default; switching it off keeps your records.</span></span>
      </label>
    </section>
  );
}

/* ------------------------------------------------------------------ network */
function Network() {
  const { settings, set } = useSettings();
  if (!settings) return null;
  const lan = settings[NETWORK_SETTINGS.localNetwork] === true;
  const web = settings[NETWORK_SETTINGS.internet] === true;
  return (
    <section className="panel" aria-labelledby="s-network">
      <h2 className="section-label" id="s-network">Network</h2>
      <p className="muted">
        The Fortress works offline. Each kind of connection is off until you switch it on, and nothing falls back to a
        less private option if a local model fails. Every request is recorded in the audit log below.
      </p>
      <label className="switch">
        <input type="checkbox" role="switch" checked={lan} onChange={(e) => void set(NETWORK_SETTINGS.localNetwork, e.target.checked)} />
        <span><strong>Local network</strong><span className="hint">Servers on this computer or your home network, such as LM Studio.</span></span>
      </label>
      <label className="switch">
        <input type="checkbox" role="switch" checked={web} onChange={(e) => void set(NETWORK_SETTINGS.internet, e.target.checked)} />
        <span><strong>Internet</strong><span className="hint">Servers outside your network. No feature in the browser version needs it.</span></span>
      </label>
    </section>
  );
}

/* ---------------------------------------------------------------- providers */
const STATUS_TEXT = (p: ProviderView): { text: string; tone: "ok" | "amber" | "" } => {
  const s = p.status;
  if (!p.config.enabled) return { text: "Off", tone: "" };
  if (s.availability === "available") return { text: `Available · ${s.models.length} model${s.models.length === 1 ? "" : "s"}`, tone: "ok" };
  if (s.reason === "policy-blocked") return { text: "Blocked by your network settings", tone: "amber" };
  return { text: s.message ?? s.reason ?? s.availability, tone: "amber" };
};

const LOCALITY_LABEL: Record<string, string> = { "on-device": "On this device", "local-network": "Local network", internet: "Internet" };

function Providers() {
  const { runtime, version, changed } = useApp();
  const { settings, set } = useSettings();
  const [providers, setProviders] = useState<ProviderView[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => runtime.providers().then(setProviders).catch((e) => setError(errorText(e)));
  useEffect(() => {
    void load();
  }, [runtime, version]);

  const defaultId = settings?.default_provider_id as string | null | undefined;

  const addMock = async () => {
    const c = await runtime.saveProvider({ kind: "mock", display_name: "Test provider (not AI)", endpoint: "", enabled: true, options: {} });
    if (!defaultId) await set("default_provider_id", c.id);
    changed();
  };

  const toggle = async (p: ProviderView, enabled: boolean) => {
    await runtime.saveProvider({ ...p.config, enabled });
    changed();
  };

  const remove = async (p: ProviderView) => {
    await runtime.store.deleteProviderConfig(p.config.id);
    if (defaultId === p.config.id) await set("default_provider_id", null);
    setConfirming(null);
    changed();
  };

  const toolCalling = async (p: ProviderView, on: boolean) => {
    await runtime.saveProvider({ ...p.config, options: { ...p.config.options, tool_calling: on } });
    changed();
  };

  return (
    <section className="panel" aria-labelledby="s-providers">
      <h2 className="section-label" id="s-providers">AI providers</h2>
      {error && <div className="notice inline">{error}</div>}
      {providers?.length === 0 && <p className="muted">No provider yet. Your messages are still saved; add one to get replies.</p>}
      <div className="provider-list">
        {providers?.map((p) => {
          const st = STATUS_TEXT(p);
          return (
            <article key={p.config.id} className="provider" aria-label={p.config.display_name}>
              <div className="provider-head">
                <strong>{p.config.display_name}</strong>
                <span className="tag">{LOCALITY_LABEL[p.locality] ?? p.locality}</span>
                <span className={`tag ${st.tone}`} data-testid="provider-status">{st.text}</span>
              </div>
              {p.config.endpoint && <div className="meta"><span>{p.config.endpoint}</span></div>}
              {p.status.models.length > 0 && (
                <ul className="models">
                  {p.status.models.slice(0, 8).map((m) => (
                    <li key={m.id}>
                      <code>{m.id}</code>
                      <span className="muted"> · context {m.contextWindow.toLocaleString()} tokens · {m.capabilities.streaming ? "streaming" : "no streaming"} · {m.capabilities.toolCalling ? "tools" : "no tools"} · structured output: {m.capabilities.structuredOutput}</span>
                    </li>
                  ))}
                  {p.status.models.length > 8 && <li className="muted">and {p.status.models.length - 8} more</li>}
                </ul>
              )}
              {p.config.kind === "mock" && <p className="muted small">Repeats your message back. For testing the app only; it is not AI.</p>}
              {p.config.kind === "openai-compatible" && (
                <label className="check compact">
                  <input type="checkbox" checked={p.config.options.tool_calling === true} onChange={(e) => void toolCalling(p, e.target.checked)} /> Tool calling
                  <span className="muted small"> · Let the model use tools (search, memory). Works only if the loaded model supports tool calls; calls that change data still ask you.</span>
                </label>
              )}
              <div className="row-actions">
                <label className="check compact">
                  <input type="checkbox" checked={p.config.enabled} onChange={(e) => void toggle(p, e.target.checked)} /> Enabled
                </label>
                <label className="check compact">
                  <input type="radio" name="default-provider" checked={defaultId === p.config.id} onChange={() => void set("default_provider_id", p.config.id)} /> Default
                </label>
                {confirming === p.config.id ? (
                  <>
                    <button className="btn small primary danger" type="button" onClick={() => void remove(p)}>Remove</button>
                    <button className="btn small ghost" type="button" onClick={() => setConfirming(null)}>Cancel</button>
                  </>
                ) : (
                  <button className="btn small ghost danger" type="button" onClick={() => setConfirming(p.config.id)}>Remove…</button>
                )}
              </div>
            </article>
          );
        })}
      </div>
      <div className="row-actions top-gap">
        <button className="btn small" type="button" onClick={() => void load()}>Check again</button>
        <button className="btn small" type="button" onClick={() => void addMock()}>Add test provider</button>
        <button className="btn small" type="button" onClick={() => setAdding((a) => !a)} aria-expanded={adding}>Add a model server…</button>
      </div>
      {adding && <AddServer onDone={() => { setAdding(false); changed(); }} />}
    </section>
  );
}

function AddServer({ onDone }: { onDone: () => void }) {
  const { runtime } = useApp();
  const [name, setName] = useState("LM Studio");
  const [endpoint, setEndpoint] = useState("http://localhost:1234/v1");
  const [model, setModel] = useState("");
  const [context, setContext] = useState("4096");
  const [error, setError] = useState<string | null>(null);

  let locality: string | null = null;
  try {
    const u = new URL(endpoint);
    if (u.protocol === "http:" || u.protocol === "https:") locality = classifyEndpoint(endpoint);
  } catch {
    locality = null;
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const cw = Number(context);
    if (!locality) return setError("Enter a full http:// or https:// address.");
    if (!Number.isInteger(cw) || cw < 512 || cw > 2_000_000) return setError("Context size must be a whole number of at least 512.");
    if (!name.trim()) return setError("Give the server a name.");
    await runtime.saveProvider({
      kind: "openai-compatible", display_name: name.trim(), endpoint: endpoint.trim(), enabled: true,
      options: { context_window: cw, ...(model.trim() ? { default_model: model.trim() } : {}) },
    });
    onDone();
  };

  return (
    <form className="sub-form" onSubmit={submit} aria-label="Add a model server">
      <p className="muted small">Any server that speaks the OpenAI chat API: LM Studio, llama.cpp server, or Ollama (use its <code>/v1</code> address).</p>
      <label className="field">Name<input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} /></label>
      <label className="field">
        Address
        <span className="hint">{locality ? `Counts as: ${LOCALITY_LABEL[locality]}. It is only contacted while that switch is on.` : "For example http://localhost:1234/v1"}</span>
        <input value={endpoint} onChange={(e) => setEndpoint(e.target.value)} inputMode="url" />
      </label>
      <label className="field">Model (optional)<span className="hint">Leave empty to use the first model the server lists.</span><input value={model} onChange={(e) => setModel(e.target.value)} /></label>
      <label className="field">Context size (tokens)<input value={context} onChange={(e) => setContext(e.target.value)} inputMode="numeric" /></label>
      {error && <div className="notice inline" role="alert">{error}</div>}
      <div className="row-actions"><button className="btn small primary" type="submit">Add server</button></div>
    </form>
  );
}

/* --------------------------------------------------------------------- data */
function Data() {
  const { runtime, changed } = useApp();
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState<{ name: string; data: BundleData; legacy?: { notes: LegacyNote[]; report: string[]; appVersion: string } } | null>(null);
  const [strategy, setStrategy] = useState<MergeStrategy>("skip");
  const [result, setResult] = useState<ImportCounts | null>(null);
  const [wiping, setWiping] = useState(false);
  const [wipeText, setWipeText] = useState("");

  const exportNow = async () => {
    download(await runtime.exportBundle(), `fortress-${fileStamp()}.fortress`, "application/zip");
    setMessage("Export created.");
    changed();
  };

  const choose = async (file: File | undefined) => {
    setResult(null);
    setPending(null);
    setMessage(null);
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const legacy = await runtime.readLegacyExport(bytes);
      const parsed = legacy ? legacy.parsed : await runtime.readBundle(bytes);
      if (!parsed.ok) {
        const where = parsed.error.line ? ` (${parsed.error.file}, line ${parsed.error.line})` : ` (${parsed.error.file})`;
        return setMessage(`This file cannot be imported: ${parsed.error.message}${where}. Nothing was changed.`);
      }
      setPending({ name: file.name, data: parsed.data, ...(legacy ? { legacy: { notes: legacy.notes, report: legacy.report, appVersion: legacy.appVersion } } : {}) });
    } catch (e) {
      setMessage(e instanceof BundleReadError || e instanceof LegacyImportError ? e.message : `Could not read the file: ${errorText(e)}`);
    }
  };

  const importNow = async () => {
    if (!pending) return;
    try {
      if (pending.legacy) {
        const r = await runtime.importLegacy(pending.data, pending.legacy.notes, pending.legacy.appVersion, strategy);
        setResult(r.counts);
        const indexed = r.notes.filter((o) => o.kind === "imported").length;
        if (r.notes.length) setMessage(`${indexed} of ${r.notes.length} old knowledge note${r.notes.length === 1 ? "" : "s"} added to the library${indexed < r.notes.length ? " (the rest were duplicates or could not be read; see Library)" : ""}.`);
      } else {
        setResult(await runtime.importBundle(pending.data, strategy));
      }
      setPending(null);
      changed();
    } catch (e) {
      setMessage(`Import failed and nothing was changed: ${errorText(e)}`);
    }
  };

  const wipeNow = async () => {
    await runtime.wipe();
    setWiping(false);
    setWipeText("");
    setMessage("All data was deleted.");
    changed();
  };

  return (
    <section className="panel" aria-labelledby="s-data">
      <h2 className="section-label" id="s-data">Your data</h2>
      <p className="muted">
        {runtime.storage.persistent ? "Stored in this browser's private storage for this site." : "Kept in memory only: it is lost when this page closes."}{" "}
        Export makes a <code>.fortress</code> file you can keep, inspect (it is a zip of JSON lines plus your original documents) or import later, including into the future iPhone app.
        Exports never contain the audit log, and provider settings are always imported switched off.
        An export from the old Fortress app (v0.1 or v0.2, a <code>.json</code> file) can be imported here too.
      </p>
      <div className="row-actions">
        <button className="btn small" type="button" onClick={() => void exportNow()}>Export everything</button>
        <label className="btn small file-btn">
          Import a file…
          <input type="file" accept=".fortress,.zip,application/zip,.json,application/json" aria-label="Import file" onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        <button className="btn small ghost danger" type="button" onClick={() => setWiping(true)}>Delete all data…</button>
      </div>
      {message && <p className="result" role="status">{message}</p>}
      {pending && (
        <div className="sub-form" aria-label="Import preview">
          <p><strong>{pending.name}</strong>{pending.legacy ? ` is an export from The Fortress v${pending.legacy.appVersion}. It converts to` : " contains"} {bundleSummary(pending.data)}{pending.legacy?.notes.length ? `, plus ${pending.legacy.notes.length} knowledge note${pending.legacy.notes.length === 1 ? "" : "s"} for the library` : ""}.</p>
          {pending.legacy && pending.legacy.report.length > 0 && (
            <ul className="report" aria-label="Conversion notes">{pending.legacy.report.map((r) => <li key={r}>{r}</li>)}</ul>
          )}
          <label className="field">
            When an item already exists
            <select value={strategy} onChange={(e) => setStrategy(e.target.value as MergeStrategy)}>
              <option value="skip">Keep mine (skip it)</option>
              <option value="replace">Replace mine with the file's</option>
            </select>
          </label>
          <div className="row-actions">
            <button className="btn small primary" type="button" onClick={() => void importNow()}>Import</button>
            <button className="btn small ghost" type="button" onClick={() => setPending(null)}>Cancel</button>
          </div>
        </div>
      )}
      {result && (
        <p className="result" role="status">
          Imported: {Object.entries(result).filter(([, c]) => c.inserted + c.replaced + c.skipped > 0).map(([t, c]) => `${t.replace(/_/g, " ")} ${c.inserted} new, ${c.replaced} replaced, ${c.skipped} skipped`).join("; ") || "nothing"}.
        </p>
      )}
      {wiping && (
        <div className="confirm" role="alertdialog" aria-label="Confirm delete all">
          <span>This permanently deletes every conversation, memory, library document, personality, provider, setting and audit entry in this browser. Export first if you want a copy. Type <strong>delete</strong> to confirm.</span>
          <input aria-label="Type delete to confirm" value={wipeText} onChange={(e) => setWipeText(e.target.value)} />
          <button className="btn small primary danger" type="button" disabled={wipeText.trim().toLowerCase() !== "delete"} onClick={() => void wipeNow()}>Delete everything</button>
          <button className="btn small ghost" type="button" onClick={() => { setWiping(false); setWipeText(""); }}>Cancel</button>
        </div>
      )}
    </section>
  );
}

const LABELS: Record<string, [string, string]> = {
  conversations: ["conversation", "conversations"], messages: ["message", "messages"], memories: ["memory", "memories"],
  provider_configs: ["provider", "providers"], settings: ["setting", "settings"], personalities: ["personality", "personalities"],
  personality_versions: ["personality version", "personality versions"], collections: ["collection", "collections"],
  documents: ["document", "documents"], chunks: ["passage", "passages"], source_notes: ["source note", "source notes"],
  retrieval_events: ["retrieval record", "retrieval records"], conversation_settings: ["conversation setting", "conversation settings"],
};
function bundleSummary(data: BundleData) {
  const parts = Object.entries(LABELS).map(([k, [one, many]]) => [(data[k as keyof BundleData] as unknown[]).length, one, many] as const).filter(([n]) => n > 0);
  const originals = Object.keys(data.originals).length;
  if (originals) parts.push([originals, "original file", "original files"]);
  return parts.length ? parts.map(([n, one, many]) => `${n} ${n === 1 ? one : many}`).join(", ") : "no data";
}

/* -------------------------------------------------------------------- audit */
const describe = (e: AuditEvent) => {
  const d = e.detail as Record<string, unknown>;
  if (e.kind === "egress" && d.outcome === "redirected") return `Redirected ${d.method} ${d.url} → ${d.to} (${d.purpose}${d.status ? `, ${d.status}` : ""})`;
  if (e.kind === "egress") return `${d.outcome === "blocked" ? "Blocked" : d.outcome === "sent" ? "Sent" : "Failed"} ${d.method} ${d.url} (${d.purpose}${d.status ? `, ${d.status}` : ""}${d.error && d.outcome !== "blocked" ? `, ${d.error}` : ""})`;
  if (e.kind === "data" && typeof d.action === "string" && d.action.startsWith("knowledge.")) {
    const what: Record<string, string> = {
      "knowledge.import": "Library import", "knowledge.import.rejected": "Library import refused", "knowledge.import.duplicate": "Library duplicate skipped",
      "knowledge.reindex": "Library re-index", "knowledge.remove": "Library document removed", "knowledge.collection.delete": "Library collection deleted",
    };
    const extra = [d.filename, d.status, d.chunks !== undefined ? `${d.chunks} passages` : null, d.reason].filter(Boolean).join(", ");
    return `${what[d.action] ?? d.action}${extra ? ` (${extra})` : ""}`;
  }
  if (e.kind === "data" && d.action === "audit-cleared") return `Audit log cleared by you (${d.removed} entr${d.removed === 1 ? "y" : "ies"} deleted; the last export's record was kept)`;
  if (e.kind === "data") return `Data ${d.action}${d.strategy ? ` (${d.strategy})` : ""}`;
  return JSON.stringify(d);
};

function Audit() {
  const { runtime, version, changed } = useApp();
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [asking, setAsking] = useState(false);
  const [cleared, setCleared] = useState<string | null>(null);
  const clear = async () => {
    setAsking(false);
    try {
      const n = await runtime.clearAudit();
      setCleared(`Audit log cleared: ${n} entr${n === 1 ? "y" : "ies"} deleted.`);
      changed();
    } catch (e) {
      setCleared(`Could not clear the audit log: ${errorText(e)}`);
    }
  };
  useEffect(() => {
    const load = () => void runtime.store.listAudit(100).then(setEvents);
    load();
    return runtime.onAudit(load); // requests also happen in the background, e.g. provider checks
  }, [runtime, version]);
  return (
    <section className="panel" aria-labelledby="s-audit">
      <h2 className="section-label" id="s-audit">Audit log</h2>
      <p className="muted">Every network request (sent, failed or blocked) and every export, import and deletion. Newest first.</p>
      {!asking && <button className="btn small ghost danger" type="button" onClick={() => { setCleared(null); setAsking(true); }} disabled={events.length === 0}>Clear audit log…</button>}
      {asking && (
        <div className="confirm" role="alertdialog" aria-label="Confirm clearing the audit log">
          <span>Clear the audit log? Deletes every entry except the record of your last export, which the Dashboard uses for its backup reminder, and adds one entry saying the log was cleared. This cannot be undone.</span>
          <button className="btn small primary danger" type="button" onClick={() => void clear()}>Clear audit log</button>
          <button className="btn small ghost" type="button" onClick={() => setAsking(false)}>Cancel</button>
        </div>
      )}
      {cleared && <p className="result" role="status">{cleared}</p>}
      {events.length === 0 ? <p className="muted">Nothing yet.</p> : (
        <ol className="audit" aria-label="Audit events">
          {events.map((e) => (
            <li key={e.id}>
              <time dateTime={e.at}>{new Date(e.at).toLocaleString()}</time>
              <span className={`tag ${e.kind === "egress" ? "cyan" : ""}`}>{e.kind}</span>
              <span className="what">{describe(e)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
