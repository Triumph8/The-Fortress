/* Tools in the browser app (contracts/tools-spec.md): the approval card a tool call waits on, the
   record of each call in a conversation, and the per-agent permissions editor. Same wording as the
   iPhone app; the rules are in core. */
import {
  type ApprovalRequest, effectiveGrant, type GrantMode, grantChoices, type Message, parseToolRecord, REASON_TEXT, RISK_LABEL,
  type ToolDefinition,
} from "@fortress/core";
import { type ReactElement, useCallback, useEffect, useState } from "react";
import { useApp } from "../context.ts";

const GRANT_LABEL: Record<GrantMode, string> = { allow: "Allow", ask: "Ask first", deny: "Don't allow" };
const args = (a: unknown) => (a && typeof a === "object" && Object.keys(a).length ? JSON.stringify(a, null, 2) : "no arguments");

export function ApprovalCard({ request, onAnswer }: { request: ApprovalRequest; onAnswer: (allow: boolean) => void }) {
  const t = request.tool;
  const where = t.origin.kind === "mcp" ? ` · from ${t.origin.serverName}` : "";
  return (
    <div className="approval" role="alertdialog" aria-label={`Approve ${t.title}?`}>
      <h3>Allow “{t.title}”?</h3>
      <p>{RISK_LABEL[t.risk]}{where}. Asking because {REASON_TEXT[request.reason]}.</p>
      <pre aria-label="Arguments">{args(request.arguments)}</pre>
      <div className="row">
        <button className="btn small primary" type="button" onClick={() => onAnswer(true)}>Allow once</button>
        <button className="btn small ghost" type="button" onClick={() => onAnswer(false)}>Don't allow</button>
      </div>
    </div>
  );
}

const STATUS: Record<string, { text: string; tone: string }> = {
  ok: { text: "ran", tone: "ok" },
  denied: { text: "not allowed", tone: "amber" },
  error: { text: "failed", tone: "amber" },
};

export function ToolCall({ message }: { message: Message }) {
  const r = parseToolRecord(message.content);
  if (!r) return null;
  const st = STATUS[r.status] ?? { text: r.status, tone: "" };
  return (
    <details className="tool-call" aria-label={`Tool ${r.title}: ${st.text}`}>
      <summary>
        <span className="t">⚙ {r.title}</span> <span className={`tag ${st.tone}`}>{st.text}{r.approved ? " · you allowed it" : ""}</span>
        <code className="args">{args(r.arguments).replace(/\s*\n\s*/g, " ")}</code>
      </summary>
      <pre>{r.output}</pre>
    </details>
  );
}

export function ToolPermissions({ agentId, name }: { agentId: string; name: string }) {
  const { runtime, version } = useApp();
  const [tools, setTools] = useState<ToolDefinition[]>([]);
  const [grants, setGrants] = useState<Map<string, GrantMode>>(new Map());

  const load = useCallback(async () => {
    setTools(await runtime.toolCatalog());
    setGrants(new Map((await runtime.store.listToolGrants(agentId)).map((g) => [g.tool_id, g.mode])));
  }, [runtime, agentId]);

  useEffect(() => {
    void load();
  }, [load, version]);

  const set = async (tool: ToolDefinition, mode: GrantMode) => {
    await runtime.store.putToolGrant({ agent_id: agentId, tool_id: tool.id, mode, updated_at: new Date().toISOString() });
    await load();
  };

  const row = (t: ToolDefinition) => (
    <li key={t.id}>
      <div>
        <strong>{t.title}</strong>
        <span className="muted small"> · {RISK_LABEL[t.risk]}</span>
        <div className="muted small tool-desc" title={t.description}>{t.description}</div>
      </div>
      <select aria-label={`${t.title} for ${name}`} value={effectiveGrant(t, grants.get(t.id))} onChange={(e) => void set(t, e.target.value as GrantMode)}>
        {grantChoices(t.risk).map((m) => <option key={m} value={m}>{GRANT_LABEL[m]}</option>)}
      </select>
    </li>
  );
  const builtin = tools.filter((t) => t.origin.kind === "builtin");
  const servers = new Map<string, { name: string; tools: ToolDefinition[] }>();
  for (const t of tools) {
    if (t.origin.kind !== "mcp") continue;
    const g = servers.get(t.origin.serverId) ?? { name: t.origin.serverName, tools: [] };
    g.tools.push(t);
    servers.set(t.origin.serverId, g);
  }

  return (
    <section className="panel" aria-label={`Tools for ${name}`}>
      <h2 className="section-label">Tools</h2>
      <p className="muted small">
        What {name} may do when a model that can call tools answers. Deleting, communicating, spending and running programs always ask
        you first. When a message uses library passages or a tool's outside results, every call asks, since that material could carry
        instructions. Tools from tool servers are off until you turn them on here.
      </p>
      <ul className="tool-grants">{builtin.map(row)}</ul>
      {[...servers.entries()].map(([id, g]) => (
        <ServerTools key={id} server={g.name} tools={g.tools} on={g.tools.filter((t) => effectiveGrant(t, grants.get(t.id)) !== "deny").length} row={row} />
      ))}
    </section>
  );
}

/* One server's tools, folded away: a server may bring hundreds. */
function ServerTools({ server, tools, on, row }: { server: string; tools: ToolDefinition[]; on: number; row: (t: ToolDefinition) => ReactElement }) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = q ? tools.filter((t) => `${t.name} ${t.title} ${t.description}`.toLowerCase().includes(q)) : tools;
  return (
    <details className="server-tools" aria-label={`Tools from ${server}`}>
      <summary><strong>From {server}</strong> <span className="muted small">· {tools.length} tools, {on} on</span></summary>
      {tools.length > 12 && (
        <input className="tool-filter" type="search" aria-label={`Find a tool from ${server}`} placeholder="Find a tool" value={query} onChange={(e) => setQuery(e.target.value)} />
      )}
      <ul className="tool-grants">{shown.map(row)}</ul>
    </details>
  );
}
