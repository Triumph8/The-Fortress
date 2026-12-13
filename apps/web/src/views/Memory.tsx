/* Memory management: what the Fortress remembers about the user, by scope.
   Reference documents live in the Library; nothing here is created from them automatically. */

import { type Conversation, MEMORY_LABEL, type Memory, type MemoryPlacement, type MemoryScope, type Personality } from "@fortress/core";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { errorText, formatWhen, useApp } from "../context.ts";

const SCOPES: { scope: MemoryScope; title: string; hint: string }[] = [
  { scope: "long_term", title: "Long-term", hint: "Lasting facts about you. Used in every conversation." },
  { scope: "preference", title: "Preferences", hint: "How you like things done. Used in every conversation." },
  { scope: "project", title: "Project", hint: "Used only in conversations set to that project." },
  { scope: "agent", title: "Agent", hint: "Used only when that agent is active." },
  { scope: "working", title: "Working", hint: "Short-lived notes for one conversation; deleted with it." },
];

export function MemoryView() {
  const { runtime, version, changed } = useApp();
  const [memories, setMemories] = useState<Memory[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [agents, setAgents] = useState<Personality[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [forgetting, setForgetting] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const load = useCallback(async () => {
    const [m, c, p] = await Promise.all([runtime.store.listMemories(), runtime.store.listConversations(), runtime.store.listPersonalities()]);
    setMemories(m);
    setConversations(c);
    setAgents(p.filter((x) => x.kind === "agent"));
  }, [runtime]);

  useEffect(() => {
    void load();
  }, [load, version]);

  const act = async (fn: () => Promise<unknown>, done?: string): Promise<boolean> => {
    setMessage(null);
    try {
      await fn();
      if (done) setMessage(done);
      await load();
      changed();
      return true;
    } catch (err) {
      setMessage(errorText(err) === "invalid-scope" ? "Choose where this memory applies (a conversation, agent or project)." : errorText(err));
      return false;
    }
  };

  const pending = memories.filter((m) => m.review_status === "pending");
  const visible = memories.filter((m) => m.review_status !== "pending" && m.review_status !== "rejected" && (showArchived || m.status === "active"));
  const where = (m: Memory) =>
    m.scope === "working" ? `Conversation: ${conversations.find((c) => c.id === m.conversation_id)?.title ?? "deleted"}`
    : m.scope === "agent" ? `Agent: ${agents.find((a) => a.id === m.agent_id)?.name ?? "deleted"}`
    : m.scope === "project" ? `Project: ${m.project}` : "";

  return (
    <div className="stack">
      <section className="panel" aria-labelledby="m-about">
        <h2 className="section-label" id="m-about">About memory</h2>
        <p className="muted">
          Memories are short facts about you that the Fortress may use in replies, labelled by where they came from. They are separate from the
          Library: importing a document never creates a memory, and library passages are never treated as facts about you. Nothing is remembered
          without your say: inferred memories wait here for your review.
        </p>
      </section>

      <AddMemory conversations={conversations} agents={agents} onAdd={(content, placement) => act(() => runtime.memories.addStated(content, "", placement), "Remembered.")} />
      {message && <p className="result" role="status">{message}</p>}

      {pending.length > 0 && (
        <section className="panel" aria-labelledby="m-review">
          <h2 className="section-label" id="m-review">Waiting for your review ({pending.length})</h2>
          <ul className="mem-list">
            {pending.map((m) => (
              <li key={m.id} className="mem">
                <span className="content">{m.content}</span>
                <span className="meta"><span className="tag amber">{MEMORY_LABEL[m.origin]}</span>{m.confidence !== null && <span>confidence {Math.round(m.confidence * 100)}%</span>}</span>
                {m.origin === "unverified" && <span className="hint">Its source is unknown, so it is used only once you state it as true.</span>}
                <span className="row-actions">
                  {m.origin === "unverified"
                    ? <button className="btn small" type="button" onClick={() => void act(() => runtime.memories.edit(m.id, m.content), "Saved as stated by you.")}>It is true: use it</button>
                    : <button className="btn small" type="button" onClick={() => void act(() => runtime.memories.confirm(m.id))}>Confirm</button>}
                  <button className="btn small ghost" type="button" onClick={() => void act(() => runtime.memories.reject(m.id))}>Reject</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <label className="check"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label>
      {SCOPES.map(({ scope, title, hint }) => {
        const list = visible.filter((m) => m.scope === scope);
        return (
          <section key={scope} className="panel" aria-labelledby={`m-${scope}`}>
            <h2 className="section-label" id={`m-${scope}`}>{title} <span className="count">{list.length}</span></h2>
            <p className="muted small">{hint}</p>
            {list.length === 0 ? <p className="muted">None.</p> : (
              <ul className="mem-list">
                {list.map((m) => (
                  <li key={m.id} className={`mem${m.status === "archived" ? " archived" : ""}`}>
                    {editing?.id === m.id ? (
                      <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void act(() => runtime.memories.edit(m.id, editing.text)).then((ok) => ok && setEditing(null)); }}>
                        <input aria-label="Memory text" value={editing.text} onChange={(e) => setEditing({ id: m.id, text: e.target.value })} autoFocus />
                        <button className="btn small" type="submit">Save</button>
                        <button className="btn small ghost" type="button" onClick={() => setEditing(null)}>Cancel</button>
                      </form>
                    ) : <span className="content">{m.content}</span>}
                    <span className="meta">
                      <span className="tag">{MEMORY_LABEL[m.origin]}</span>
                      {where(m) && <span>{where(m)}</span>}
                      {m.status === "archived" && <span className="tag amber">archived</span>}
                      <span>{formatWhen(m.updated_at)}</span>
                    </span>
                    <span className="row-actions">
                      <button className="btn small ghost" type="button" onClick={() => setEditing({ id: m.id, text: m.content })}>Edit</button>
                      {scope === "working" && <button className="btn small ghost" type="button" onClick={() => void act(() => runtime.memories.place(m.id, { scope: "long_term" }), "Kept as a long-term memory.")}>Keep long-term</button>}
                      {m.status === "active"
                        ? <button className="btn small ghost" type="button" onClick={() => void act(() => runtime.memories.archive(m.id))}>Archive</button>
                        : <button className="btn small ghost" type="button" onClick={() => void act(() => runtime.memories.restore(m.id))}>Restore</button>}
                      {forgetting === m.id ? (
                        <>
                          <button className="btn small primary danger" type="button" onClick={() => void act(() => runtime.memories.forget(m.id), "Forgotten permanently.").then(() => setForgetting(null))}>Forget permanently</button>
                          <button className="btn small ghost" type="button" onClick={() => setForgetting(null)}>Cancel</button>
                        </>
                      ) : <button className="btn small ghost danger" type="button" onClick={() => setForgetting(m.id)}>Forget…</button>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

function AddMemory({ conversations, agents, onAdd }: { conversations: Conversation[]; agents: Personality[]; onAdd: (content: string, p: MemoryPlacement) => Promise<boolean> }) {
  const [content, setContent] = useState("");
  const [scope, setScope] = useState<MemoryScope>("long_term");
  const [target, setTarget] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const placement: MemoryPlacement = scope === "working" ? { scope, conversationId: target } : scope === "agent" ? { scope, agentId: target } : scope === "project" ? { scope, project: target } : { scope };
    if (await onAdd(content, placement)) setContent(""); // keep the text if it was refused
  };
  return (
    <section className="panel" aria-labelledby="m-add">
      <h2 className="section-label" id="m-add">Add a memory</h2>
      <form className="inline-form" onSubmit={(e) => void submit(e)}>
        <label className="field">Fact or preference<input value={content} maxLength={2000} onChange={(e) => setContent(e.target.value)} /></label>
        <label className="field">Applies to
          <select value={scope} onChange={(e) => { setScope(e.target.value as MemoryScope); setTarget(""); }}>
            {SCOPES.map((s) => <option key={s.scope} value={s.scope}>{s.title}</option>)}
          </select>
        </label>
        {scope === "working" && (
          <label className="field">Conversation
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">Choose…</option>
              {conversations.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          </label>
        )}
        {scope === "agent" && (
          <label className="field">Agent
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">Choose…</option>
              {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
        )}
        {scope === "project" && <label className="field">Project<input value={target} maxLength={200} onChange={(e) => setTarget(e.target.value)} /></label>}
        <button className="btn small primary" type="submit" disabled={!content.trim()}>Remember</button>
      </form>
    </section>
  );
}
