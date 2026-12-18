import {
  type ApprovalRequest, type ChatEvent, type Collection, type Conversation, type ConversationSettings, DEFAULT_CONVERSATION_SETTINGS, type Message, type Personality, PROGRESSION_SETTING,
  type RetrievalEvent, type WebMode,
} from "@fortress/core";
import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { errorText, formatWhen, useApp } from "../context.ts";
import { Crystal } from "../Crystal.tsx";
import { Markdown } from "../markdown.tsx";
import { type SourceList, Sources } from "./Sources.tsx";
import { ApprovalCard, ToolCall } from "./Tools.tsx";

type Meta = Extract<ChatEvent, { type: "meta" }>;

type Options = Omit<ConversationSettings, "conversation_id">;
const fromEvent = (e: RetrievalEvent): SourceList => ({ refs: e.results, included: null, semanticNote: e.mode === "keyword" ? "Found by keyword search." : null });

const STATUS_LABEL: Partial<Record<Message["status"], string>> = { partial: "Stopped early", error: "Failed" };

export function CommandView() {
  const { runtime, version } = useApp();
  const svc = runtime.conversations;
  const [threads, setThreads] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState<{ text: string; meta: Meta | null; using: string | null } | null>(null);
  const [approval, setApproval] = useState<{ request: ApprovalRequest; answer: (allow: boolean) => void } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastMeta, setLastMeta] = useState<Meta | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [options, setOptions] = useState<Options>({ ...DEFAULT_CONVERSATION_SETTINGS });
  const [agents, setAgents] = useState<Personality[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [sources, setSources] = useState<Map<string, SourceList>>(new Map()); // by user message id
  const [liveSources, setLiveSources] = useState<SourceList | null>(null);
  const [webMode, setWebMode] = useState<WebMode | "off">("off"); // for the next message only (web-spec)
  const [chipsOpen, setChipsOpen] = useState(false);
  const [progressOn, setProgressOn] = useState(false);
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
    if (!activeId) {
      setSources(new Map());
      return setMessages([]);
    }
    void runtime.store.listMessages(activeId).then(setMessages);
    void runtime.store.getConversationSettings(activeId).then(({ conversation_id: _, ...o }) => {
      setOptions(o);
      setChipsOpen(o.collection_ids.length === 0);
    });
    void loadSources(activeId);
  }, [activeId, runtime, version]);

  useEffect(() => {
    void runtime.store.listPersonalities().then((ps) => setAgents(ps.filter((p) => p.kind === "agent")));
    void runtime.store.listCollections().then(setCollections);
    void runtime.settings().then((s) => setProgressOn(s[PROGRESSION_SETTING] === true));
  }, [runtime, version]);

  async function loadSources(id: string) {
    const events = await runtime.store.listRetrievalEvents({ conversationId: id, limit: 1000 });
    setSources(new Map(events.filter((e) => e.message_id).map((e) => [e.message_id!, fromEvent(e)])));
  }

  const saveOptions = async (patch: Partial<Options>) => {
    const next = { ...options, ...patch };
    setOptions(next);
    if (activeId) await runtime.store.putConversationSettings({ conversation_id: activeId, ...next });
  };

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [messages, streaming?.text, approval]);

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
    setOptions({ ...DEFAULT_CONVERSATION_SETTINGS });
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
        await runtime.store.putConversationSettings({ conversation_id: id, ...options });
        setActiveId(id);
      }
      const controller = new AbortController();
      abortRef.current = controller;
      setDraft("");
      const web = webMode === "off" ? undefined : webMode;
      setWebMode("off");
      setStreaming({ text: "", meta: null, using: web ? "the web" : null });
      // A call waits here until the person answers; Stop counts as "don't allow".
      const approve = (request: ApprovalRequest) =>
        new Promise<boolean>((resolve) => {
          const answer = (allow: boolean) => {
            setApproval(null);
            controller.signal.removeEventListener("abort", stop);
            resolve(allow);
          };
          const stop = () => answer(false);
          controller.signal.addEventListener("abort", stop, { once: true });
          setApproval({ request, answer });
        });
      for await (const ev of svc.send(id, text, controller.signal, { approve, ...(web ? { web } : {}) })) {
        if (ev.type === "user") {
          setMessages((m) => [...m, ev.message]);
          void loadThreads();
        } else if (ev.type === "meta") {
          setLastMeta(ev);
          setStreaming((s) => (s ? { ...s, meta: ev } : s));
        } else if (ev.type === "delta") {
          setStreaming((s) => (s ? { ...s, text: s.text + ev.text, using: null } : s));
        } else if (ev.type === "tool-start") {
          setStreaming((s) => (s ? { ...s, using: ev.title } : s));
        } else if (ev.type === "tool") {
          setMessages((m) => [...m, ev.message]);
          setStreaming((s) => (s ? { ...s, using: null } : s));
        } else if (ev.type === "sources") {
          setLiveSources({
            refs: ev.hits.map((h) => ({ chunk_id: h.chunk.id, document_id: h.document.id, rank: h.rank, score: h.score, sources: h.sources, citation: h.citation })),
            included: ev.included,
            semanticNote: ev.semantic.available ? null : `Semantic search unavailable: ${ev.semantic.reason}`,
          });
        } else if (ev.type === "notice") {
          setNotice(ev.message);
        }
      }
    } catch (err) {
      setNotice(errorText(err));
    } finally {
      abortRef.current = null;
      setApproval(null);
      setStreaming(null);
      if (id) {
        setMessages(await runtime.store.listMessages(id));
        await loadSources(id);
      }
      setLiveSources(null);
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

        <div className="convo-options" aria-label="Conversation options">
          <label>Agent
            <select value={options.agent_id ?? ""} onChange={(e) => void saveOptions({ agent_id: e.target.value || null })} disabled={!!streaming}>
              <option value="">Core personality</option>
              {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label>Library
            <select value={options.knowledge_mode} onChange={(e) => {
              const mode = e.target.value as Options["knowledge_mode"];
              if (mode === "collections" && options.collection_ids.length === 0) setChipsOpen(true);
              void saveOptions({ knowledge_mode: mode });
            }} disabled={!!streaming}>
              <option value="off">Off</option>
              <option value="all">All collections</option>
              <option value="collections">Chosen collections</option>
            </select>
          </label>
          <label>Project
            <input value={options.project} maxLength={200} placeholder="none" onChange={(e) => setOptions({ ...options, project: e.target.value })}
              onBlur={(e) => void saveOptions({ project: e.target.value.trim() })} />
          </label>
          {progressOn && (
            <button className={`btn small${options.progression ? " system-on" : " ghost"}`} type="button" aria-pressed={options.progression}
              onClick={() => void saveOptions({ progression: !options.progression })} disabled={!!streaming}
              title="In a System session the Fortress acts as your guide: it can see your progress and propose quests and progress for you to confirm.">
              {options.progression ? "End System session" : "Start System session"}
            </button>
          )}
          {options.knowledge_mode === "collections" && (
            <details className="chips-box" open={chipsOpen} onToggle={(e) => setChipsOpen(e.currentTarget.open)}>
              <summary>{options.collection_ids.length === 0 ? "Choose collections" : collections.filter((c) => options.collection_ids.includes(c.id)).map((c) => c.name).join(", ")}</summary>
            <fieldset className="chips" aria-label="Collections to search">
              {collections.map((c) => (
                <label key={c.id} className={`chip${options.collection_ids.includes(c.id) ? " on" : ""}`}>
                  <input type="checkbox" checked={options.collection_ids.includes(c.id)}
                    onChange={(e) => void saveOptions({ collection_ids: e.target.checked ? [...options.collection_ids, c.id] : options.collection_ids.filter((x) => x !== c.id) })} />
                  {c.name}
                </label>
              ))}
              {options.collection_ids.length === 0 && <span className="hint">Choose at least one, or nothing is searched.</span>}
            </fieldset>
            </details>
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
          {messages.map((m, i) => {
            if (m.role === "tool") return <ToolCall key={m.id} message={m} />;
            // The user message this reply answers (tool calls may sit between them).
            const asked = m.role === "assistant" ? messages.slice(0, i).reverse().find((x) => x.role === "user" || x.role === "assistant") : undefined;
            const src = asked?.role === "user" ? sources.get(asked.id) : undefined;
            const next = messages.slice(i + 1).find((x) => x.role !== "tool");
            const unanswered = m.role === "user" && next?.role !== "assistant" && !streaming ? sources.get(m.id) : undefined;
            return (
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
              {(src ?? unanswered) && <Sources list={(src ?? unanswered)!} />}
            </div>
            );
          })}
          {approval && <ApprovalCard request={approval.request} onAnswer={approval.answer} />}
          {streaming && streaming.meta && !approval && (
            <div className="msg assistant streaming">
              <div className="who">Fortress</div>
              <div className="body md">{streaming.text ? <Markdown text={streaming.text} /> : streaming.using ? <p className="muted">Using {streaming.using}…</p> : null}</div>
              <div className="model">{streaming.meta.providerName} · {streaming.meta.model}</div>
              {liveSources && <Sources list={liveSources} />}
            </div>
          )}
          <div ref={endRef} />
        </div>

        <form className="composer" onSubmit={send}>
          <textarea aria-label="Message" placeholder="Message the Fortress…  (Enter to send, Shift+Enter for a new line)" value={draft}
            onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} rows={2} />
          <select aria-label="Web for this message" value={webMode} disabled={!!streaming} onChange={(e) => setWebMode(e.target.value as WebMode | "off")}
            title="Search Wikipedia, or read the https:// links in the message, over the internet (Internet must be on in Settings → Network). For this message only.">
            <option value="off">No web</option>
            <option value="answer">Search the web</option>
            <option value="report">Web report</option>
          </select>
          {streaming
            ? <button className="btn" type="button" onClick={() => abortRef.current?.abort()}>Stop</button>
            : <button className="btn primary" type="submit" disabled={!draft.trim()}>Send</button>}
        </form>
      </div>
    </div>
  );
}
