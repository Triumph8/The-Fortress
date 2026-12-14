/* Command: talk with the Fortress. Threads, streaming replies, Stop (the partial reply is kept and
   marked), and the same notices as the web app when no provider can answer. Replies are shown as
   plain text here; formatted (Markdown) replies come with the M4 screens. */
import { type ChatEvent, type Conversation, type Message } from "@fortress/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, type ScrollViewInstance, StyleSheet, Text, TextInput, View } from "react-native";
import { errorText, useApp } from "../context.ts";
import { Crystal } from "../ui/Crystal.tsx";
import { Button, Muted, Notice, Panel, styles as kit } from "../ui/kit.tsx";
import { color, font } from "../ui/theme.ts";

type Meta = Extract<ChatEvent, { type: "meta" }>;

const STATUS_LABEL: Partial<Record<Message["status"], string>> = { partial: "Stopped early", error: "Failed" };

export function CommandScreen() {
  const { runtime, version } = useApp();
  const svc = runtime.conversations;
  const [threads, setThreads] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState<{ text: string; meta: Meta | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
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

  useEffect(() => {
    if (!activeId) return setMessages([]);
    void runtime.store.listMessages(activeId).then(setMessages);
  }, [runtime, activeId]);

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
        } else if (ev.type === "meta") setStreaming((s) => (s ? { ...s, meta: ev } : s));
        else if (ev.type === "delta") setStreaming((s) => (s ? { ...s, text: s.text + ev.text } : s));
        else if (ev.type === "notice") setNotice(ev.message);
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
          {messages.map((m) => <Bubble key={m.id} who={m.role} text={m.content} model={m.model_id} status={STATUS_LABEL[m.status]} />)}
          {streaming && <Bubble who="assistant" text={streaming.text || "…"} model={streaming.meta?.model ?? null} live />}
          {notice && <Notice>{notice}</Notice>}
        </ScrollView>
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

function Bubble({ who, text, model, status, live }: { who: Message["role"]; text: string; model: string | null; status?: string | undefined; live?: boolean }) {
  const mine = who === "user";
  return (
    <View style={[s.msg, mine ? s.mine : s.theirs]} accessibilityLabel={mine ? "You" : "Fortress"}>
      <Text style={[s.who, mine && { textAlign: "right" }]}>{mine ? "You" : "Fortress"}{live ? " · replying" : ""}</Text>
      <Text style={s.text} selectable>{text}</Text>
      {!mine && (model || status) ? <Text style={s.meta}>{[model, status].filter(Boolean).join(" · ")}</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: "rgba(255,255,255,0.8)", borderBottomWidth: 1, borderBottomColor: color.line },
  title: { flex: 1, ...font.body, color: color.ice, fontWeight: "600", textAlign: "center" },
  pad: { padding: 12, gap: 10 },
  row: { flexDirection: "row", gap: 8 },
  empty: { alignItems: "center", gap: 12, paddingVertical: 40, paddingHorizontal: 20 },
  msg: { maxWidth: "88%", borderWidth: 1, borderRadius: 10, padding: 10 },
  mine: { alignSelf: "flex-end", backgroundColor: "rgba(214,236,252,0.95)", borderColor: color.lineHi },
  theirs: { alignSelf: "flex-start", backgroundColor: "rgba(255,255,255,0.94)", borderColor: color.line },
  who: { ...font.label, fontSize: 10, color: "#0d4f8f", marginBottom: 2 },
  text: { ...font.body, color: color.text },
  meta: { ...font.small, fontSize: 11.5, color: color.muted, marginTop: 4 },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: 8, padding: 10, backgroundColor: "rgba(255,255,255,0.9)", borderTopWidth: 1, borderTopColor: color.line },
  input: { flex: 1, ...font.body, color: color.ice, maxHeight: 120, backgroundColor: color.field, borderWidth: 1, borderColor: color.lineHi, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
});
