/* Settings → Tool servers: MCP servers the agents may use (contracts/tools-spec.md §9). A server's
   tools are offered only after "Check tools" has fetched them; each tool's risk class comes from
   the server's own description until the person sets it, and agents ask before using any of them
   until allowed under Personality → Tools. */
import { classifyEndpoint, mcpRisk, type McpServer, RISK_CLASSES, RISK_LABEL, type RiskClass } from "@fortress/core";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { errorText, useApp } from "../context.ts";

const LOCALITY_LABEL: Record<string, string> = { "on-device": "On this device", "local-network": "Local network", internet: "Internet" };

export function ToolServers() {
  const { runtime, version, changed } = useApp();
  const [servers, setServers] = useState<McpServer[]>([]);
  const [status, setStatus] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => setServers(await runtime.store.listMcpServers()), [runtime]);
  useEffect(() => {
    void load();
  }, [load, version]);

  const check = async (s: McpServer) => {
    setBusy(s.id);
    try {
      const { server, info } = await runtime.checkMcpServer(s.id);
      setStatus((m) => ({ ...m, [s.id]: { ok: true, text: `${server.tools.length} tool${server.tools.length === 1 ? "" : "s"} from ${info.name} ${info.version}`.trim() } }));
    } catch (e) {
      setStatus((m) => ({ ...m, [s.id]: { ok: false, text: errorText(e) } }));
    } finally {
      setBusy(null);
      changed();
    }
  };

  const setRisk = async (s: McpServer, tool: string, risk: RiskClass) => {
    await runtime.updateMcpServer(s.id, { tool_risks: { ...s.tool_risks, [tool]: risk } });
    changed();
  };

  return (
    <section className="panel" aria-labelledby="s-mcp">
      <h2 className="section-label" id="s-mcp">Tool servers</h2>
      <p className="muted small">
        Programs that offer tools over MCP, such as REA on your computer. A server is contacted only while its Network switch is on,
        and only when you check its tools or an agent uses one. Each tool asks you first until you allow it under Personality → Tools;
        tools that delete, communicate, spend or change the system always ask. What tools return is treated as outside material.
      </p>
      {servers.length === 0 && <p className="muted">No tool server yet.</p>}
      <div className="provider-list">
        {servers.map((s) => {
          const st = status[s.id];
          return (
            <article key={s.id} className="provider" aria-label={`Tool server ${s.name}`}>
              <div className="provider-head">
                <strong>{s.name}</strong>
                <span className="tag">{LOCALITY_LABEL[classifyEndpoint(s.endpoint)] ?? "Unknown"}</span>
                <span className={`tag ${s.enabled ? "ok" : ""}`}>{s.enabled ? "on" : "off"}</span>
              </div>
              <div className="meta"><span>{s.endpoint}</span></div>
              {st && <div className={st.ok ? "muted small" : "notice inline"} role="status">{st.text}</div>}
              {s.tools.length === 0
                ? <p className="muted small">No tools fetched yet: use Check tools.</p>
                : (
                  <ul className="tool-grants">
                    {s.tools.map((t) => (
                      <li key={t.name}>
                        <div>
                          <strong>{t.title ?? t.annotations?.title ?? t.name}</strong> <code className="muted small">{t.name}</code>
                          {t.description && <div className="muted small tool-desc" title={t.description}>{t.description}</div>}
                        </div>
                        <select aria-label={`Risk of ${t.name}`} value={mcpRisk(t, s.tool_risks[t.name])} onChange={(e) => void setRisk(s, t.name, e.target.value as RiskClass)}>
                          {RISK_CLASSES.map((r) => <option key={r} value={r}>{RISK_LABEL[r]}</option>)}
                        </select>
                      </li>
                    ))}
                  </ul>
                )}
              <div className="row-actions">
                <label className="check compact">
                  <input type="checkbox" checked={s.enabled} onChange={(e) => void runtime.updateMcpServer(s.id, { enabled: e.target.checked }).then(changed)} /> Enabled
                </label>
                <button className="btn small" type="button" disabled={busy === s.id} onClick={() => void check(s)}>{busy === s.id ? "Checking…" : "Check tools"}</button>
                {confirming === s.id ? (
                  <>
                    <button className="btn small primary danger" type="button" onClick={() => void runtime.removeMcpServer(s.id).then(() => { setConfirming(null); changed(); })}>Remove</button>
                    <button className="btn small ghost" type="button" onClick={() => setConfirming(null)}>Cancel</button>
                  </>
                ) : (
                  <button className="btn small ghost danger" type="button" onClick={() => setConfirming(s.id)}>Remove…</button>
                )}
              </div>
            </article>
          );
        })}
      </div>
      <div className="row-actions top-gap">
        <button className="btn small" type="button" onClick={() => setAdding((a) => !a)} aria-expanded={adding}>Add a tool server…</button>
      </div>
      {adding && <AddToolServer onDone={() => { setAdding(false); changed(); }} />}
    </section>
  );
}

function AddToolServer({ onDone }: { onDone: () => void }) {
  const { runtime } = useApp();
  const [name, setName] = useState("REA");
  const [endpoint, setEndpoint] = useState("");
  const [error, setError] = useState<string | null>(null);
  let locality: string | null = null;
  try {
    const u = new URL(endpoint.trim());
    if (u.protocol === "http:" || u.protocol === "https:") locality = classifyEndpoint(endpoint.trim());
  } catch {
    locality = null;
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!locality) return setError("Enter a full http:// or https:// address, such as http://localhost:3000/mcp.");
    if (!name.trim()) return setError("Give the server a name.");
    await runtime.addMcpServer(name.trim(), endpoint.trim());
    onDone();
  };
  return (
    <form className="sub-form" onSubmit={submit} aria-label="Add a tool server">
      <p className="muted small">The server's MCP address (Streamable HTTP). Servers that only run as a command on your computer (stdio) are not supported.</p>
      <label className="field">Name<input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} /></label>
      <label className="field">
        Address
        <span className="hint">{locality ? `Counts as: ${LOCALITY_LABEL[locality]}. It is only contacted while that switch is on.` : "For example http://localhost:3000/mcp"}</span>
        <input value={endpoint} onChange={(e) => setEndpoint(e.target.value)} inputMode="url" placeholder="http://localhost:3000/mcp" />
      </label>
      {error && <div className="notice inline" role="alert">{error}</div>}
      <div className="row-actions"><button className="btn small primary" type="submit">Add server</button></div>
    </form>
  );
}
