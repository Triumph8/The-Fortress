import type { ChatEvent, Conversation, Message } from "@fortress/core";
import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { errorText, formatWhen, useApp } from "../context.ts";
import { Crystal } from "../Crystal.tsx";
import { Markdown } from "../markdown.tsx";

type Meta = Extract<ChatEvent, { type: "meta" }>;

const STATUS_LABEL: Partial<Record<Message["status"], string>> = { partial: "Stopped early", error: "Failed" };

export function CommandView() {
  const { runtime, version } = useApp();
  const svc = runtime.conversations;
  const [threads, setThreads] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState<{ text: string; meta: Meta | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastMeta, setLastMeta] = useState<Meta | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const active = threads.find((t) => t.id === activeId) ?? null;

  const loadThreads = useCallback(async () => {
    const list = await runtime.store.listConversations();
    setThreads(list);
    return list;
  }, [runtime]);

  useEffect(() => {
    void loadThreads().then((list) => setActiveId((id) => (id && list.some((t) => t.id === id) ? id : (list[0]?.id ?? null))));
  }, [loadThreads, version]);

  useEffect(() => {
    setConfirmDelete(false);
    setRenaming(null);
    setNotice(null);
    setLastMeta(null);
    if (!activeId) return setMessages([]);
    void runtime.store.listMessages(activeId).then(setMessages);
  }, [activeId, runtime, version]);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [messages, streaming?.text]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const select = (id: string) => {
    abortRef.current?.abort();
    setActiveId(id);
    setListOpen(false);
  };

  const newConversation = async () => {
    abortRef.current?.abort();
    const c = await svc.create();
    await loadThreads();
    setActiveId(c.id);
    setListOpen(false);
  };

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || streaming) return;
    setNotice(null);
    setLastMeta(null);
    let id = activeId;
    try {
      if (!id) {
        id = (await svc.create()).id;
        setActiveId(id);
      }
      const controller = new AbortController();
      abortRef.current = controller;
      setDraft("");
      setStreaming({ text: "", meta: null });
      for await (const ev of svc.send(id, text, controller.signal)) {
        if (ev.type === "user") {
          setMessages((m) => [...m, ev.message]);
          void loadThreads();
        } else if (ev.type === "meta") {
          setLastMeta(ev);
          setStreaming((s) => (s ? { ...s, meta: ev } : s));
        } else if (ev.type === "delta") {
          setStreaming((s) => (s ? { ...s, text: s.text + ev.text } : s));
        } else if (ev.type === "notice") {
          setNotice(ev.message);
        }
      }
    } catch (err) {
      setNotice(errorText(err));
    } finally {
      abortRef.current = null;
      setStreaming(null);
      if (id) setMessages(await runtime.store.listMessages(id));
      await loadThreads();
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  const saveRename = async (e: FormEvent) => {
    e.preventDefault();
    if (!active || renaming === null) return;
    try {
      await svc.rename(active.id, renaming);
      setRenaming(null);
      await loadThreads();
    } catch (err) {
      setNotice(errorText(err));
    }
  };

  const remove = async () => {
    if (!active) return;
    abortRef.current?.abort();
    await runtime.store.deleteConversation(active.id);
    const list = await loadThreads();
    setActiveId(list[0]?.id ?? null);
  };

  const fallbackNote = lastMeta?.fallback ? `Your default provider could not answer, so ${lastMeta.providerName} (equally or more local) was used.` : null;
  const droppedNote = lastMeta && lastMeta.prompt.dropped.history > 0
    ? `${lastMeta.prompt.dropped.history} older message${lastMeta.prompt.dropped.history === 1 ? " was" : "s were"} left out to fit ${lastMeta.model}'s context.`
    : null;

  return (
    <div className={`command${listOpen ? " list-open" : ""}`}>
      <aside className="threads" aria-label="Conversations">
        <div className="threads-head">
          <button className="btn primary" type="button" onClick={newConversation}>New conversation</button>
        </div>
        <div className="threads-list">
          {threads.length === 0 && <p className="muted pad">No conversations yet.</p>}
          {threads.map((t) => (
            <button key={t.id} type="button" className={`thread${t.id === activeId ? " active" : ""}`} onClick={() => select(t.id)} aria-current={t.id === activeId}>
              <span className="t">{t.title}</span>
              <span className="d">{formatWhen(t.updated_at)}</span>
            </button>
          ))}
        </div>
      </aside>

      <div className="chat">
        <div className="chat-head">
          <button className="btn small ghost threads-toggle" type="button" onClick={() => setListOpen((o) => !o)} aria-expanded={listOpen}>Threads</button>
          {renaming !== null && active ? (
            <form className="rename" onSubmit={saveRename}>
              <input aria-label="Conversation title" value={renaming} maxLength={500} autoFocus onChange={(e) => setRenaming(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setRenaming(null)} />
              <button className="btn small" type="submit">Save</button>
              <button className="btn small ghost" type="button" onClick={() => setRenaming(null)}>Cancel</button>
            </form>
          ) : (
            <>
              <span className="title">{active?.title ?? "New conversation"}</span>
              {active && (
                <>
                  <button className="btn small ghost" type="button" onClick={() => setRenaming(active.title)} disabled={!!streaming}>Rename</button>
                  <button className="btn small ghost danger" type="button" onClick={() => setConfirmDelete(true)} disabled={!!streaming}>Delete</button>
                </>
              )}
            </>
          )}
        </div>

        {confirmDelete && active && (
          <div className="confirm" role="alertdialog" aria-label="Confirm delete">
            <span>Delete “{active.title}” and its {messages.length} message{messages.length === 1 ? "" : "s"}? This cannot be undone.</span>
            <button className="btn small primary danger" type="button" onClick={remove}>Delete permanently</button>
            <button className="btn small ghost" type="button" onClick={() => setConfirmDelete(false)}>Cancel</button>
          </div>
        )}
        {notice && <div className="notice" role="status">{notice}</div>}
        {(fallbackNote || droppedNote) && <div className="info" role="status">{[fallbackNote, droppedNote].filter(Boolean).join(" ")}</div>}

        <div className="messages" aria-live="polite">
          {messages.length === 0 && !streaming && (
            <div className="welcome">
              <Crystal />
              <h2>The Fortress</h2>
              <p>Everything stays on this device unless you switch a connection on in Settings.</p>
            </div>
          )}
          {messages.map((m) => (
            <div key={m.id} className={`msg ${m.role}`} data-status={m.status}>
              <div className="who">{m.role === "user" ? "You" : "Fortress"}</div>
              {m.role === "assistant"
                ? <div className="body md"><Markdown text={m.content} /></div>
                : <div className="body">{m.content}</div>}
              {m.role === "assistant" && (
                <div className="model">
                  {m.model_id}
                  {STATUS_LABEL[m.status] && <span className="tag amber">{STATUS_LABEL[m.status]}</span>}
                </div>
              )}
            </div>
          ))}
          {streaming && streaming.meta && (
            <div className="msg assistant streaming">
              <div className="who">Fortress</div>
              <div className="body md">{streaming.text ? <Markdown text={streaming.text} /> : null}</div>
              <div className="model">{streaming.meta.providerName} · {streaming.meta.model}</div>
            </div>
          )}
          <div ref={endRef} />
        </div>

        <form className="composer" onSubmit={send}>
          <textarea aria-label="Message" placeholder="Message the Fortress…  (Enter to send, Shift+Enter for a new line)" value={draft}
            onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} rows={2} />
          {streaming
            ? <button className="btn" type="button" onClick={() => abortRef.current?.abort()}>Stop</button>
            : <button className="btn primary" type="submit" disabled={!draft.trim()}>Send</button>}
        </form>
      </div>
    </div>
  );
}
