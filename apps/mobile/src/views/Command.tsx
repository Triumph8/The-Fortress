/* Command: talk with the Fortress. Threads, streaming replies, Stop (the partial reply is kept and
   marked), per-conversation options (agent, library, project), the library passages each reply
   drew on, and the same notices as the web app when no provider can answer. With a model that can
   call tools, each call is shown, and calls that need the user's approval wait on a card here.
   "Web" above the message box reads the web for the next message only (web-spec, D22). */
import {
  type ApprovalRequest, type ChatEvent, type Collection, type Conversation, type ConversationSettings, DEFAULT_CONVERSATION_SETTINGS, type Message, type Personality, PROGRESSION_SETTING,
  type RetrievalEvent, type WebMode,
} from "@fortress/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, type ScrollViewInstance, StyleSheet, Text, TextInput, View } from "react-native";
import { errorText, useApp } from "../context.ts";
import { Crystal } from "../ui/Crystal.tsx";
import { Markdown } from "../ui/Markdown.tsx";
import { Button, Choice, Field, Muted, Notice, Panel, SwitchRow, styles as kit } from "../ui/kit.tsx";
import { color, font } from "../ui/theme.ts";
import { type SourceList, Sources } from "./Sources.tsx";
import { ApprovalCard, ToolCall } from "./Tools.tsx";

type Meta = Extract<ChatEvent, { type: "meta" }>;
type Options = Omit<ConversationSettings, "conversation_id">;
const fromEvent = (e: RetrievalEvent): SourceList => ({ refs: e.results, included: null, semanticNote: e.mode === "keyword" ? "Found by keyword search." : null });

const STATUS_LABEL: Partial<Record<Message["status"], string>> = { partial: "Stopped early", error: "Failed" };

export function CommandScreen() {
  const { runtime, version } = useApp();
  const svc = runtime.conversations;
  const [threads, setThreads] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState<{ text: string; meta: Meta | null; using: string | null } | null>(null);
  const [approval, setApproval] = useState<{ request: ApprovalRequest; answer: (allow: boolean) => void } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [options, setOptions] = useState<Options>({ ...DEFAULT_CONVERSATION_SETTINGS });
  const [agents, setAgents] = useState<Personality[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [progressOn, setProgressOn] = useState(false);
  const [sources, setSources] = useState<Map<string, SourceList>>(new Map()); // by user message id
  const [liveSources, setLiveSources] = useState<SourceList | null>(null);
  const [webMode, setWebMode] = useState<WebMode | "off">("off"); // for the next message only
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<ScrollViewInstance | null>(null);
  const active = threads.find((t) => t.id === activeId) ?? null;

  const loadThreads = useCallback(async () => {
    const list = await runtime.store.listConversations();
    setThreads(list);
    return list;
  }, [runtime]);

  useEffect(() => {
    void loadThreads().then((list) => setActiveId((id) => (id && list.some((t) => t.id === id) ? id : (list[0]?.id ?? null))));
  }, [loadThreads, version]);

  const loadSources = useCallback(async (id: string) => {
    const events = await runtime.store.listRetrievalEvents({ conversationId: id, limit: 1000 });
    setSources(new Map(events.filter((e) => e.message_id).map((e) => [e.message_id!, fromEvent(e)])));
  }, [runtime]);

  useEffect(() => {
    if (!activeId) {
      setSources(new Map());
      return setMessages([]);
    }
    void runtime.store.listMessages(activeId).then(setMessages);
    void runtime.store.getConversationSettings(activeId).then(({ conversation_id: _, ...o }) => setOptions(o));
    void loadSources(activeId);
  }, [runtime, activeId, loadSources]);

  useEffect(() => {
    void runtime.store.listPersonalities().then((ps) => setAgents(ps.filter((p) => p.kind === "agent")));
    void runtime.store.listCollections().then(setCollections);
    void runtime.settings().then((st) => setProgressOn(st[PROGRESSION_SETTING] === true));
  }, [runtime, version]);

  const saveOptions = async (patch: Partial<Options>) => {
    const next = { ...options, ...patch };
    setOptions(next);
    if (activeId) await runtime.store.putConversationSettings({ conversation_id: activeId, ...next });
  };

  /* Switching threads clears what belonged to the last one. (Not done when a first message creates
     a thread, or its notice would be wiped as it arrives.) */
  const open = (id: string | null) => {
    setActiveId(id);
    setNotice(null);
    setConfirmDelete(false);
    setListOpen(false);
  };

  const newConversation = async () => {
    abortRef.current?.abort();
    const c = await svc.create();
    await loadThreads();
    setOptions({ ...DEFAULT_CONVERSATION_SETTINGS });
    open(c.id);
  };

  const send = async () => {
    const text = draft.trim();
    if (!text || streaming) return;
    setNotice(null);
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
        } else if (ev.type === "meta") setStreaming((s) => (s ? { ...s, meta: ev } : s));
        else if (ev.type === "web") setStreaming((s) => (s ? { ...s, using: null } : s));
        else if (ev.type === "delta") setStreaming((s) => (s ? { ...s, text: s.text + ev.text, using: null } : s));
        else if (ev.type === "tool-start") setStreaming((s) => (s ? { ...s, using: ev.title } : s));
        else if (ev.type === "tool") {
          setMessages((m) => [...m, ev.message]);
          setStreaming((s) => (s ? { ...s, using: null } : s));
        }
        else if (ev.type === "sources") {
          setLiveSources({
            refs: ev.hits.map((h) => ({ chunk_id: h.chunk.id, document_id: h.document.id, rank: h.rank, score: h.score, sources: h.sources, citation: h.citation })),
            included: ev.included,
            semanticNote: ev.semantic.available ? null : `Semantic search unavailable: ${ev.semantic.reason}`,
          });
        } else if (ev.type === "notice") setNotice(ev.message);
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

  const remove = async () => {
    if (!active) return;
    abortRef.current?.abort();
    await runtime.store.deleteConversation(active.id);
    const list = await loadThreads();
    open(list[0]?.id ?? null);
  };

  return (
    <KeyboardAvoidingView style={kit.fill} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
      <View style={s.head}>
        <Button small title={listOpen ? "Close" : `Threads (${threads.length})`} onPress={() => setListOpen((o) => !o)} />
        <Text style={s.title} numberOfLines={1} accessibilityRole="header">{active?.title ?? "New conversation"}</Text>
        <Button small title="New" label="New conversation" onPress={() => void newConversation()} />
      </View>
      <View style={s.optionsBar}>
        <Button small tone="ghost" title={optionsOpen ? "Hide options" : `Options · ${summary(options, agents, progressOn)}`} label="Conversation options"
          onPress={() => setOptionsOpen((o) => !o)} disabled={!!streaming} />
      </View>
      {optionsOpen && !streaming && (
        <ScrollView style={s.options} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
          <Choice label="Agent" value={options.agent_id ?? ""} onChange={(v) => void saveOptions({ agent_id: v || null })}
            options={[{ value: "", label: "Core personality" }, ...agents.map((a) => ({ value: a.id, label: a.name }))]} />
          <Choice label="Library" value={options.knowledge_mode} onChange={(v) => void saveOptions({ knowledge_mode: v })}
            options={[{ value: "off", label: "Off" }, { value: "all", label: "All collections" }, { value: "collections", label: "Chosen collections" }]} />
          {options.knowledge_mode === "collections" && (
            <>
              <Choice label="Collections to search" value={options.collection_ids} options={collections.map((c) => ({ value: c.id, label: c.name }))}
                onChange={(id) => void saveOptions({ collection_ids: options.collection_ids.includes(id) ? options.collection_ids.filter((x) => x !== id) : [...options.collection_ids, id] })} />
              {options.collection_ids.length === 0 && <Muted small>Choose at least one, or nothing is searched.</Muted>}
            </>
          )}
          {progressOn && (
            <SwitchRow title="System session" hint="The Fortress acts as your guide: it sees your progress and proposes quests and progress for you to confirm on the Progress tab."
              value={options.progression} onChange={(v) => void saveOptions({ progression: v })} />
          )}
          <Field label="Project" placeholder="none" value={options.project} maxLength={200} onChangeText={(project) => setOptions({ ...options, project })}
            onEndEditing={() => void saveOptions({ project: options.project.trim() })} />
        </ScrollView>
      )}

      {listOpen ? (
        <ScrollView style={kit.fill} contentContainerStyle={s.pad}>
          <Panel label="Threads">
            {threads.length === 0 && <Muted>No conversations yet.</Muted>}
            {threads.map((t) => (
              <Button key={t.id} tone={t.id === activeId ? "primary" : "ghost"} title={t.title} label={`Open ${t.title}`}
                onPress={() => open(t.id)} />
            ))}
          </Panel>
          {active && (
            <View style={s.row}>
              {confirmDelete ? (
                <>
                  <Button small tone="danger" title="Delete for good" onPress={() => void remove()} />
                  <Button small tone="ghost" title="Cancel" onPress={() => setConfirmDelete(false)} />
                </>
              ) : (
                <Button small tone="ghost" title="Delete this thread…" onPress={() => setConfirmDelete(true)} />
              )}
            </View>
          )}
        </ScrollView>
      ) : (
        <ScrollView ref={scrollRef} style={kit.fill} contentContainerStyle={s.pad} onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}>
          {messages.length === 0 && !streaming && (
            <View style={s.empty}>
              <Crystal size={64} />
              <Muted>Ask anything. Replies come from the AI provider you choose in Settings; nothing leaves this iPhone unless you switch a network on.</Muted>
            </View>
          )}
          {messages.map((m, i) => {
            if (m.role === "tool") return <ToolCall key={m.id} message={m} />;
            // The user message this reply answers (tool calls may sit between them).
            const asked = m.role === "assistant" ? messages.slice(0, i).reverse().find((x) => x.role === "user" || x.role === "assistant") : undefined;
            const src = asked?.role === "user" ? sources.get(asked.id) : undefined;
            const next = messages.slice(i + 1).find((x) => x.role !== "tool");
            const unanswered = m.role === "user" && next?.role !== "assistant" && !streaming ? sources.get(m.id) : undefined;
            const list = src ?? unanswered;
            return (
              <View key={m.id} style={s.turn}>
                <Bubble who={m.role} text={m.content} model={m.model_id} status={STATUS_LABEL[m.status]} />
                {list && <Sources list={list} />}
              </View>
            );
          })}
          {approval && <ApprovalCard request={approval.request} onAnswer={approval.answer} />}
          {streaming && !approval && <Bubble who="assistant" text={streaming.text || (streaming.using ? `Using ${streaming.using}…` : "…")} model={streaming.meta?.model ?? null} live />}
          {streaming && liveSources && <Sources list={liveSources} />}
          {notice && <Notice>{notice}</Notice>}
        </ScrollView>
      )}

      {!streaming && (
        <View style={s.webBar}>
          <Choice label="Web for this message" value={webMode} onChange={setWebMode}
            options={[{ value: "off", label: "No web" }, { value: "answer", label: "Search the web" }, { value: "report", label: "Web report" }]} />
          {webMode !== "off" && (
            <Muted small>
              Searches Wikipedia, or reads the https:// links in your message, over this iPhone's internet connection (Internet must be on in
              Settings → Network). The model on your chosen provider writes the reply from what it reads, with numbered sources.
            </Muted>
          )}
        </View>
      )}
      <View style={s.composer}>
        <TextInput
          accessibilityLabel="Message" placeholder="Message the Fortress" placeholderTextColor={color.muted}
          value={draft} onChangeText={setDraft} multiline style={s.input} editable={!streaming}
        />
        {streaming ? (
          <Button tone="danger" title="Stop" onPress={() => abortRef.current?.abort()} />
        ) : (
          <Button tone="primary" title="Send" disabled={!draft.trim()} onPress={() => void send()} />
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

/* "Core · library off" etc., so the options in force are visible while they are folded away. */
function summary(o: Options, agents: Personality[], progressOn = false) {
  const agent = o.agent_id ? (agents.find((a) => a.id === o.agent_id)?.name ?? "agent") : "Core";
  const library = o.knowledge_mode === "off" ? "library off" : o.knowledge_mode === "all" ? "all collections" : `${o.collection_ids.length} collection${o.collection_ids.length === 1 ? "" : "s"}`;
  return [progressOn && o.progression ? "System session" : "", agent, library, o.project ? `project ${o.project}` : ""].filter(Boolean).join(" · ");
}

function Bubble({ who, text, model, status, live }: { who: Message["role"]; text: string; model: string | null; status?: string | undefined; live?: boolean }) {
  const mine = who === "user";
  return (
    <View style={[s.msg, mine ? s.mine : s.theirs]} accessibilityLabel={mine ? "You" : "Fortress"}>
      <Text style={[s.who, mine && { textAlign: "right" }]}>{mine ? "You" : "Fortress"}{live ? " · replying" : ""}</Text>
      {mine ? <Text style={s.text} selectable>{text}</Text> : <Markdown text={text} />}
      {!mine && (model || status) ? <Text style={s.meta}>{[model, status].filter(Boolean).join(" · ")}</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: "rgba(255,255,255,0.8)", borderBottomWidth: 1, borderBottomColor: color.line },
  title: { flex: 1, ...font.body, color: color.ice, fontWeight: "600", textAlign: "center" },
  pad: { padding: 12, gap: 10 },
  row: { flexDirection: "row", gap: 8 },
  turn: { gap: 6 },
  optionsBar: { paddingHorizontal: 8, backgroundColor: "rgba(255,255,255,0.7)", borderBottomWidth: 1, borderBottomColor: color.line },
  options: { maxHeight: 320, backgroundColor: "rgba(255,255,255,0.88)", borderBottomWidth: 1, borderBottomColor: color.line },
  empty: { alignItems: "center", gap: 12, paddingVertical: 40, paddingHorizontal: 20 },
  msg: { maxWidth: "88%", borderWidth: 1, borderRadius: 10, padding: 10 },
  mine: { alignSelf: "flex-end", backgroundColor: "rgba(214,236,252,0.95)", borderColor: color.lineHi },
  theirs: { alignSelf: "flex-start", backgroundColor: "rgba(255,255,255,0.94)", borderColor: color.line },
  who: { ...font.label, fontSize: 10, color: "#0d4f8f", marginBottom: 2 },
  text: { ...font.body, color: color.text },
  meta: { ...font.small, fontSize: 11.5, color: color.muted, marginTop: 4 },
  webBar: { paddingHorizontal: 10, paddingTop: 4, backgroundColor: "rgba(255,255,255,0.9)", borderTopWidth: 1, borderTopColor: color.line },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: 8, padding: 10, backgroundColor: "rgba(255,255,255,0.9)", borderTopWidth: 1, borderTopColor: color.line },
  input: { flex: 1, ...font.body, color: color.ice, maxHeight: 120, backgroundColor: color.field, borderWidth: 1, borderColor: color.lineHi, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
});
