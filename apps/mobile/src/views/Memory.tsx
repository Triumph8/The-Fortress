/* Memory: what the Fortress remembers about the user, by scope, with the review queue for inferred
   memories. Same rules and wording as the web app: nothing is remembered without the user's say,
   and library documents never become memories. Every memory can be edited, archived or forgotten. */
import { type Conversation, MEMORY_LABEL, type Memory, type MemoryPlacement, type MemoryScope, type Personality } from "@fortress/core";
import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { errorText, formatWhen, useApp } from "../context.ts";
import { Button, Choice, Confirm, Field, Muted, Notice, Panel, SectionLabel, SwitchRow, Tag, styles as kit } from "../ui/kit.tsx";
import { color, font } from "../ui/theme.ts";

const SCOPES: { scope: MemoryScope; title: string; hint: string }[] = [
  { scope: "long_term", title: "Long-term", hint: "Lasting facts about you. Used in every conversation." },
  { scope: "preference", title: "Preferences", hint: "How you like things done. Used in every conversation." },
  { scope: "project", title: "Project", hint: "Used only in conversations set to that project." },
  { scope: "agent", title: "Agent", hint: "Used only when that agent is active." },
  { scope: "working", title: "Working", hint: "Short-lived notes for one conversation; deleted with it." },
];

export function MemoryScreen() {
  const { runtime, version, changed } = useApp();
  const [memories, setMemories] = useState<Memory[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [agents, setAgents] = useState<Personality[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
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
    <ScrollView style={kit.fill} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Panel label="About memory">
        <SectionLabel>About memory</SectionLabel>
        <Muted small>
          Memories are short facts about you that the Fortress may use in replies, labelled by where they came from. They are separate from the
          Library: importing a document never creates a memory, and library passages are never treated as facts about you. Nothing is remembered
          without your say: inferred memories wait here for your review.
        </Muted>
      </Panel>

      <AddMemory conversations={conversations} agents={agents} onAdd={(content, placement) => act(() => runtime.memories.addStated(content, "", placement), "Remembered.")} />
      {message ? <Notice>{message}</Notice> : null}

      {pending.length > 0 && (
        <Panel label="Waiting for your review">
          <SectionLabel>{`Waiting for your review (${pending.length})`}</SectionLabel>
          {pending.map((m) => (
            <View key={m.id} style={s.mem} accessibilityLabel={`Pending memory: ${m.content}`}>
              <Text style={s.content}>{m.content}</Text>
              <View style={kit.row}>
                <Tag tone="amber">{MEMORY_LABEL[m.origin]}</Tag>
                {m.confidence !== null && <Muted small>{`confidence ${Math.round(m.confidence * 100)}%`}</Muted>}
              </View>
              {m.origin === "unverified" && <Muted small>Its source is unknown, so it is used only once you state it as true.</Muted>}
              <View style={kit.row}>
                {m.origin === "unverified"
                  ? <Button small title="It is true: use it" onPress={() => void act(() => runtime.memories.edit(m.id, m.content), "Saved as stated by you.")} />
                  : <Button small title="Confirm" label={`Confirm ${m.content}`} onPress={() => void act(() => runtime.memories.confirm(m.id))} />}
                <Button small tone="ghost" title="Reject" label={`Reject ${m.content}`} onPress={() => void act(() => runtime.memories.reject(m.id))} />
              </View>
            </View>
          ))}
        </Panel>
      )}

      <SwitchRow title="Show archived" hint="Archived memories are kept but not used in replies." value={showArchived} onChange={setShowArchived} />
      {SCOPES.map(({ scope, title, hint }) => {
        const list = visible.filter((m) => m.scope === scope);
        return (
          <Panel key={scope} label={`${title} memories`}>
            <SectionLabel>{`${title} · ${list.length}`}</SectionLabel>
            <Muted small>{hint}</Muted>
            {list.length === 0 ? <Muted>None.</Muted> : list.map((m) => (
              <View key={m.id} style={[s.mem, m.status === "archived" && s.archived]}>
                {editing?.id === m.id ? (
                  <>
                    <TextInput accessibilityLabel="Memory text" value={editing.text} onChangeText={(text) => setEditing({ id: m.id, text })} style={kit.input} multiline autoFocus />
                    <View style={kit.row}>
                      <Button small tone="primary" title="Save" onPress={() => void act(() => runtime.memories.edit(m.id, editing.text)).then((ok) => ok && setEditing(null))} />
                      <Button small tone="ghost" title="Cancel" onPress={() => setEditing(null)} />
                    </View>
                  </>
                ) : <Text style={s.content} selectable>{m.content}</Text>}
                <View style={kit.row}>
                  <Tag>{MEMORY_LABEL[m.origin]}</Tag>
                  {m.status === "archived" && <Tag tone="amber">archived</Tag>}
                  <Muted small>{[where(m), formatWhen(m.updated_at)].filter(Boolean).join(" · ")}</Muted>
                </View>
                <View style={kit.row}>
                  <Button small tone="ghost" title="Edit" label={`Edit ${m.content}`} onPress={() => setEditing({ id: m.id, text: m.content })} />
                  {scope === "working" && <Button small tone="ghost" title="Keep long-term" onPress={() => void act(() => runtime.memories.place(m.id, { scope: "long_term" }), "Kept as a long-term memory.")} />}
                  {m.status === "active"
                    ? <Button small tone="ghost" title="Archive" label={`Archive ${m.content}`} onPress={() => void act(() => runtime.memories.archive(m.id))} />
                    : <Button small tone="ghost" title="Restore" label={`Restore ${m.content}`} onPress={() => void act(() => runtime.memories.restore(m.id))} />}
                  <Confirm
                    title="Forget…" label={`Forget ${m.content}`} confirm="Forget permanently"
                    warning="Forget this memory? It is deleted from this iPhone and cannot be brought back."
                    onConfirm={() => act(() => runtime.memories.forget(m.id), "Forgotten permanently.")}
                  />
                </View>
              </View>
            ))}
          </Panel>
        );
      })}
    </ScrollView>
  );
}

function AddMemory({ conversations, agents, onAdd }: { conversations: Conversation[]; agents: Personality[]; onAdd: (content: string, p: MemoryPlacement) => Promise<boolean> }) {
  const [content, setContent] = useState("");
  const [scope, setScope] = useState<MemoryScope>("long_term");
  const [target, setTarget] = useState("");
  const submit = async () => {
    const placement: MemoryPlacement = scope === "working" ? { scope, conversationId: target } : scope === "agent" ? { scope, agentId: target } : scope === "project" ? { scope, project: target } : { scope };
    if (await onAdd(content, placement)) setContent(""); // keep the text if it was refused
  };
  return (
    <Panel label="Add a memory">
      <SectionLabel>Add a memory</SectionLabel>
      <Field label="Fact or preference" value={content} maxLength={2000} onChangeText={setContent} autoCapitalize="sentences" autoCorrect />
      <Choice label="Applies to" value={scope} options={SCOPES.map((x) => ({ value: x.scope, label: x.title }))} onChange={(v) => { setScope(v); setTarget(""); }} />
      {scope === "working" && (conversations.length
        ? <Choice label="Conversation" value={target} options={conversations.map((c) => ({ value: c.id, label: c.title }))} onChange={setTarget} />
        : <Muted small>No conversations yet.</Muted>)}
      {scope === "agent" && (agents.length
        ? <Choice label="Agent" value={target} options={agents.map((a) => ({ value: a.id, label: a.name }))} onChange={setTarget} />
        : <Muted small>No agents yet. Create one under Personality.</Muted>)}
      {scope === "project" && <Field label="Project name" value={target} maxLength={200} onChangeText={setTarget} />}
      <Button tone="primary" title="Remember" disabled={!content.trim()} onPress={() => void submit()} />
    </Panel>
  );
}

const s = StyleSheet.create({
  pad: { padding: 12, paddingBottom: 40 },
  mem: { gap: 6, paddingVertical: 10, borderTopWidth: 1, borderTopColor: color.line },
  archived: { opacity: 0.6 },
  content: { ...font.body, color: color.text },
});
