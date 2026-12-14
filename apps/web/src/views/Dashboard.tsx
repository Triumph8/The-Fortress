/* Dashboard (decision D9): how the Fortress is doing, at a glance. Reads only; the actions live
   in Settings and the Library. */
import { providerStatusText, type SystemStatus } from "@fortress/core";
import { useCallback, useEffect, useState } from "react";
import { errorText, formatBytes, useApp } from "../context.ts";

const LOCALITY_LABEL: Record<string, string> = { "on-device": "On this device", "local-network": "Local network", internet: "Internet" };
const TONE = { ok: "ok", warn: "amber", off: "" } as const;

const dateText = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function DashboardView() {
  const { runtime, version } = useApp();
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const load = useCallback(async () => {
    setChecking(true);
    try {
      setStatus(await runtime.status());
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setChecking(false);
    }
  }, [runtime]);

  useEffect(() => {
    void load();
  }, [load, version]);

  if (!status) return <div className="stack">{error ? <div className="notice">{error}</div> : <p className="muted">Checking…</p>}</div>;
  const s = status.stats;
  const d = s.documents;

  return (
    <div className="stack dashboard">
      <section className="panel" aria-labelledby="d-attention">
        <h2 className="section-label" id="d-attention">Needs attention</h2>
        {error && <div className="notice inline">{error}</div>}
        {status.attention.length === 0
          ? <p className="muted">Nothing needs your attention.</p>
          : (
            <ul className="attention">
              {status.attention.map((a) => (
                <li key={a.text} className={a.level}><span className={`dot ${a.level === "warn" ? "warn" : ""}`} aria-hidden="true" />{a.text}</li>
              ))}
            </ul>
          )}
        <div className="row-actions">
          <button className="btn small" type="button" onClick={() => void load()} disabled={checking}>{checking ? "Checking…" : "Check again"}</button>
          <span className="muted small">Checked {dateText(status.at)}</span>
        </div>
      </section>

      <section className="panel" aria-labelledby="d-models">
        <h2 className="section-label" id="d-models">Models</h2>
        {status.providers.length === 0 && <p className="muted">No model provider yet. Add one in Settings.</p>}
        <ul className="kv">
          {status.providers.map((p) => {
            const st = providerStatusText(p);
            return (
              <li key={p.config.id}>
                <span>{p.config.display_name} <span className="tag">{LOCALITY_LABEL[p.locality] ?? p.locality}</span></span>
                <span className={`tag ${TONE[st.tone]}`}>{st.text}</span>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="panel" aria-labelledby="d-network">
        <h2 className="section-label" id="d-network">Network</h2>
        <ul className="kv">
          <li><span>Local network</span><span>{status.network.localNetwork ? "On" : "Off"}</span></li>
          <li><span>Internet</span><span>{status.network.internet ? "On" : "Off"}</span></li>
          <li><span>Tool servers</span><span>{status.toolServers.length === 0 ? "None" : status.toolServers.map((t) => `${t.name} (${t.enabled ? `${t.tools} tools` : "off"})`).join(", ")}</span></li>
        </ul>
        <p className="muted small">Change these in Settings. Every request is in the audit log.</p>
      </section>

      <section className="panel" aria-labelledby="d-storage">
        <h2 className="section-label" id="d-storage">Storage</h2>
        <ul className="kv">
          <li><span>Where</span><span>{status.storage.persistent ? "Saved in this browser" : "In memory only"}</span></li>
          <li><span>Database</span><span>{s.databaseBytes === null ? "Unknown size" : formatBytes(s.databaseBytes)}</span></li>
          <li><span>Original files</span><span>{formatBytes(s.originalsBytes)}</span></li>
          <li><span>Conversations</span><span>{s.conversations} ({s.messages} messages)</span></li>
          <li><span>Memories</span><span>{s.memories.confirmed} confirmed, {s.memories.pending} to review, {s.memories.archived} archived</span></li>
        </ul>
      </section>

      <section className="panel" aria-labelledby="d-library">
        <h2 className="section-label" id="d-library">Library index</h2>
        <ul className="kv">
          <li><span>Documents</span><span>{d.total} in {s.collections} collections</span></li>
          <li><span>Read in full</span><span>{d.indexed}</span></li>
          <li><span>Partly read · need OCR · unreadable</span><span>{d.partial} · {d.needs_ocr} · {d.failed}</span></li>
          <li><span>Keyword index</span><span>{s.keywordIndexed} of {s.chunks} passages</span></li>
          <li>
            <span>Semantic index</span>
            <span>{status.semantic.available ? `${Math.min(status.semantic.indexed, s.chunks)} of ${s.chunks} passages` : status.semantic.reason}</span>
          </li>
        </ul>
      </section>

      <section className="panel" aria-labelledby="d-backup">
        <h2 className="section-label" id="d-backup">Backup</h2>
        <ul className="kv">
          <li>
            <span>Last full export</span>
            <span>{status.backup.lastExportAt ? `${dateText(status.backup.lastExportAt)} (${status.backup.daysSince === 0 ? "today" : `${status.backup.daysSince} days ago`})` : "Never"}</span>
          </li>
        </ul>
        <p className="muted small">An export (Settings → Your data) is a file with everything, which you keep. Clearing this browser's site data deletes the Fortress's data here.</p>
      </section>
    </div>
  );
}
