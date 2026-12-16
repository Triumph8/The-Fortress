/* Personality: the core identity and agents, versioned and independent of any model. Same rules and
   wording as the web app. The fixed rules are always first and cannot be edited; a personality is a
   simulated identity and the rules keep it honest about that. Import and export go through the
   iPhone's own file picker and share sheet. */
import {
  blankPersonality, composePersona, DEFAULT_PERSONALITY_ID, exportPersonality, FIXED_GUARDRAILS, parsePersonalityExport,
  type Personality, type PersonalityDocument, type PersonalityVersion,
} from "@fortress/core";
import { decodeUtf8 } from "@fortress/ingest";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { errorText, safeFileName, useApp } from "../context.ts";
import { Button, Choice, Confirm, Field, Muted, Notice, Panel, SectionLabel, SwitchRow, Tag, styles as kit } from "../ui/kit.tsx";
import { color, font } from "../ui/theme.ts";
import { ToolPermissions } from "./Tools.tsx";

const LISTS: { key: "principles" | "communication" | "influences" | "preferences" | "safety"; label: string; hint: string }[] = [
  { key: "principles", label: "Operating principles", hint: "One per line." },
  { key: "communication", label: "Communication style", hint: "One per line." },
  { key: "influences", label: "Influences", hint: "One per line. The model draws on their spirit; it does not imitate or quote them." },
  { key: "preferences", label: "Your preferences", hint: "One per line, e.g. “Use metric units.”" },
  { key: "safety", label: "Safety, privacy and permission rules", hint: "One per line. Added after the fixed rules below; they cannot remove them." },
];

const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
type Run = (fn: () => Promise<unknown>, done?: string) => Promise<void>;

export function PersonalityScreen() {
  const { runtime, version, changed } = useApp();
  const [all, setAll] = useState<Personality[]>([]);
  const [activeId, setActiveId] = useState<string>(DEFAULT_PERSONALITY_ID);
  const [selected, setSelected] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [newAgent, setNewAgent] = useState("");

  const load = useCallback(async () => {
    const list = await runtime.store.listPersonalities();
    setAll(list);
    const s = (await runtime.settings()).active_personality_id as string | null;
    const active = s && list.some((p) => p.id === s && p.kind === "core") ? s : (list.find((p) => p.kind === "core")?.id ?? DEFAULT_PERSONALITY_ID);
    setActiveId(active);
    setSelected((cur) => (cur && list.some((p) => p.id === cur) ? cur : active));
  }, [runtime]);

  useEffect(() => {
    void load();
  }, [load, version]);

  const cores = all.filter((p) => p.kind === "core");
  const agents = all.filter((p) => p.kind === "agent");

  const run: Run = async (fn, done) => {
    setMessage(null);
    try {
      await fn();
      if (done) setMessage(done);
      await load();
      changed();
    } catch (err) {
      setMessage(errorText(err));
    }
  };

  const importFile = () =>
    run(async () => {
      if (!runtime.files) throw new Error("Choosing files is not available in this build.");
      const picked = await runtime.files.pick({ multiple: false, types: ["application/json"] });
      const file = picked?.[0];
      if (!file) return;
      const text = decodeUtf8(file.bytes);
      if (text === null) throw new Error("This file is not a text file, so it cannot be a personality export.");
      const parsed = parsePersonalityExport(text);
      const p = await runtime.personalities.create(parsed.kind, parsed.document, parsed.kind === "agent" ? activeId : null, `Imported from ${file.name}`);
      setSelected(p.id);
      setMessage("Imported as a new personality.");
    });

  const createAgent = () =>
    run(async () => {
      const p = await runtime.personalities.create("agent", blankPersonality(newAgent.trim()), activeId);
      setSelected(p.id);
      setNewAgent("");
    }, "Agent created.");

  return (
    <ScrollView style={kit.fill} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Panel label="Active personality">
        <SectionLabel>Active personality</SectionLabel>
        <Muted small>
          The personality is stored here, separate from any AI model: changing models keeps it, and editing it changes no provider. It is a
          simulated identity; the fixed rules below keep it honest about that.
        </Muted>
        <Choice label="Core personality used in conversations" value={activeId} options={cores.map((c) => ({ value: c.id, label: c.name }))}
          onChange={(v) => void run(() => runtime.store.setSetting("active_personality_id", v))} />
        <Button small title="Import a personality…" onPress={() => void importFile()} />
        {message ? <Notice>{message}</Notice> : null}
      </Panel>

      <Panel label="Personalities">
        <SectionLabel>Personalities</SectionLabel>
        <Choice label="Core" value={selected ?? ""} options={cores.map((p) => ({ value: p.id, label: p.id === activeId ? `${p.name} · active` : p.name }))} onChange={setSelected} />
        <Muted small>Agents inherit the active core identity and add their own role. Choose one per conversation in Command.</Muted>
        {agents.length
          ? <Choice label="Agents" value={selected ?? ""} options={agents.map((p) => ({ value: p.id, label: p.name }))} onChange={setSelected} />
          : <Muted small>No agents yet.</Muted>}
        <Field label="New agent" value={newAgent} maxLength={100} onChangeText={setNewAgent} autoCapitalize="words" />
        <Button small title="Create agent" disabled={!newAgent.trim()} onPress={() => void createAgent()} />
      </Panel>

      {selected && <Editor key={selected} id={selected} activeId={activeId} onSelect={setSelected} run={run} />}
      {selected && <ToolPermissions key={`tools-${selected}`} agentId={selected} name={all.find((p) => p.id === selected)?.name ?? "this personality"} />}
    </ScrollView>
  );
}

function Editor({ id, activeId, onSelect, run }: { id: string; activeId: string; onSelect: (id: string) => void; run: Run }) {
  const { runtime, version } = useApp();
  const [personality, setPersonality] = useState<Personality | null>(null);
  const [doc, setDoc] = useState<PersonalityDocument | null>(null);
  const [base, setBase] = useState<PersonalityDocument | null>(null);
  const [versions, setVersions] = useState<PersonalityVersion[]>([]);
  const [text, setText] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [showPreview, setShowPreview] = useState(false);

  const load = useCallback(async () => {
    const loaded = await runtime.personalities.load(id);
    setPersonality(loaded.personality);
    setDoc(structuredClone(loaded.document));
    setText(Object.fromEntries(LISTS.map((l) => [l.key, loaded.document[l.key].join("\n")])));
    setVersions(await runtime.store.listPersonalityVersions(id));
    setBase(loaded.personality.kind === "agent" && loaded.personality.base_id ? (await runtime.personalities.load(loaded.personality.base_id)).document : null);
  }, [runtime, id]);

  useEffect(() => {
    void load().catch(() => setPersonality(null));
  }, [load, version]);

  const current = useMemo<PersonalityDocument | null>(
    () => (doc ? { ...doc, ...Object.fromEntries(LISTS.map((l) => [l.key, lines(text[l.key] ?? "")])) } : null),
    [doc, text],
  );
  const preview = useMemo(() => {
    if (!current || !personality) return null;
    return personality.kind === "agent" && base ? composePersona(base, current) : composePersona(current);
  }, [current, personality, base]);

  if (!personality || !doc || !current) return <Panel><Muted>Loading…</Muted></Panel>;
  const isAgent = personality.kind === "agent";
  const next = Math.max(0, ...versions.map((v) => v.version)) + 1;

  const save = () =>
    run(async () => {
      await runtime.personalities.save(id, current, note);
      setNote("");
      await load();
    }, "Saved as a new version. The next reply uses it.");

  // A personality file loaded into this personality as its next version (earlier versions stay, and can be restored).
  const loadVersion = async () => {
    if (!runtime.files) return run(async () => { throw new Error("Choosing files is not available in this build."); });
    let file;
    try {
      file = (await runtime.files.pick({ multiple: false, types: ["application/json"] }))?.[0];
    } catch (e) {
      return run(async () => { throw e; });
    }
    if (!file) return;
    const picked = file;
    await run(async () => {
      const text = decodeUtf8(picked.bytes);
      if (text === null) throw new Error("This file is not a text file, so it cannot be a personality export.");
      const parsed = parsePersonalityExport(text);
      if (parsed.kind !== personality.kind) {
        throw new Error(`This file holds ${parsed.kind === "core" ? "a core personality" : "an agent"}, and this is ${isAgent ? "an agent" : "a core personality"}. Use Import a personality… to add it separately.`);
      }
      await runtime.personalities.save(id, parsed.document, `Loaded from ${picked.name}`);
      await load();
    }, "Loaded as a new version. The next reply uses it; earlier versions are listed below and can be restored.");
  };

  const exportIt = () =>
    run(async () => {
      if (!runtime.files) throw new Error("Sharing is not available in this build.");
      await runtime.files.share(new TextEncoder().encode(exportPersonality(personality.kind, current)), `${safeFileName(personality.name)}.personality.json`, "application/json");
    });

  const area = (value: string, onChangeText: (v: string) => void, label: string, max = 8000) => (
    <TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText} maxLength={max} multiline style={[kit.input, s.area]} placeholderTextColor={color.muted} />
  );

  return (
    <Panel label="Personality editor">
      <SectionLabel>{personality.name}</SectionLabel>
      <Muted small>{`${isAgent ? "Agent · inherits the core identity" : "Core personality"} · version ${personality.active_version}`}</Muted>
      <View style={kit.row}>
        <Button small tone="ghost" title="Export" label={`Export ${personality.name}`} onPress={() => void exportIt()} />
        <Button small tone="ghost" title="Load a new version from file…" label={`Load a new version of ${personality.name} from a file`} onPress={() => void loadVersion()} />
        {!isAgent && <Button small tone="ghost" title="Duplicate" onPress={() => void run(async () => { const p = await runtime.personalities.create("core", { ...current, name: `${current.name} (copy)` }, null, `Copied from ${personality.name}`); onSelect(p.id); }, "Copied.")} />}
        {id !== activeId && (
          <Confirm
            title="Delete…" label={`Delete ${personality.name}`} confirm="Delete permanently"
            warning={`Delete “${personality.name}” and all ${versions.length} of its versions?${isAgent ? " Its agent memories are deleted too." : ""} This cannot be undone. Export it first to keep a copy.`}
            onConfirm={() => run(async () => { await runtime.personalities.remove(id); onSelect(activeId); }, "Deleted.")}
          />
        )}
      </View>

      <Field label="Name" value={doc.name} maxLength={100} onChangeText={(name) => setDoc({ ...doc, name })} autoCapitalize="words" />
      <Text style={kit.fieldLabel}>{isAgent ? "Role" : "Core identity"}</Text>
      {area(doc.identity, (identity) => setDoc({ ...doc, identity }), isAgent ? "Role" : "Core identity")}
      {LISTS.map((l) => (
        <View key={l.key} style={s.block}>
          <Text style={kit.fieldLabel}>{l.label}</Text>
          <Muted small>{l.hint}</Muted>
          {area(text[l.key] ?? "", (v) => setText({ ...text, [l.key]: v }), l.label)}
        </View>
      ))}

      <View style={s.group}>
        <Text style={kit.fieldLabel}>Progression personality</Text>
        <SwitchRow title="Use a progression voice" hint="System-inspired: quests and status reports." value={doc.progression.enabled}
          onChange={(enabled) => setDoc({ ...doc, progression: { ...doc.progression, enabled } })} />
        {area(doc.progression.instructions, (instructions) => setDoc({ ...doc, progression: { ...doc.progression, instructions } }), "Progression instructions", 4000)}
      </View>

      <View style={s.group}>
        <Text style={kit.fieldLabel}>Domain behaviour</Text>
        <Muted small>Used when a conversation's library is set to one collection with the same name.</Muted>
        {doc.domains.map((d, i) => (
          <View key={i} style={s.block}>
            <TextInput accessibilityLabel={`Domain ${i + 1} name`} value={d.name} maxLength={100} style={kit.input} placeholder="Collection name" placeholderTextColor={color.muted}
              onChangeText={(name) => setDoc({ ...doc, domains: doc.domains.map((x, j) => (j === i ? { ...x, name } : x)) })} />
            {area(d.instructions, (instructions) => setDoc({ ...doc, domains: doc.domains.map((x, j) => (j === i ? { ...x, instructions } : x)) }), `Domain ${i + 1} instructions`, 4000)}
            <Button small tone="ghost" title="Remove" label={`Remove domain ${d.name || i + 1}`} onPress={() => setDoc({ ...doc, domains: doc.domains.filter((_, j) => j !== i) })} />
          </View>
        ))}
        <Button small tone="ghost" title="Add domain" onPress={() => setDoc({ ...doc, domains: [...doc.domains, { name: "", instructions: "" }] })} />
      </View>

      <View style={s.group} accessibilityLabel="Fixed rules">
        <Text style={kit.fieldLabel}>Fixed rules</Text>
        <Muted small>Always first, in every personality and agent. Not editable.</Muted>
        {FIXED_GUARDRAILS.map((g, i) => <Text key={g} style={s.rule}>{`${i + 1}. ${g}`}</Text>)}
      </View>

      <Field label="Version note" hint="Optional: what changed" value={note} maxLength={500} onChangeText={setNote} autoCapitalize="sentences" />
      <Button tone="primary" title={`Save as version ${next}`} disabled={!doc.name.trim()} onPress={() => void save()} />

      {preview && (
        <View style={s.group}>
          <Button small tone="ghost" title={showPreview ? "Hide preview" : "Preview what the model receives"} onPress={() => setShowPreview((v) => !v)} />
          {showPreview && (
            <Text style={s.preview} selectable accessibilityLabel="Preview">
              {[preview.system_prompt, "Rules:\n" + preview.guardrails.map((g) => "- " + g).join("\n"), preview.agentInstructions ? "Current role instructions:\n" + preview.agentInstructions : ""].filter(Boolean).join("\n\n")}
            </Text>
          )}
        </View>
      )}

      <View style={s.group} accessibilityLabel="Version history">
        <Text style={kit.fieldLabel}>Version history</Text>
        {versions.map((v) => (
          <View key={v.version} style={s.version}>
            <View style={kit.flex}>
              <Text style={s.rule}>{`Version ${v.version}`}</Text>
              <Muted small>{`${new Date(v.created_at).toLocaleString()}${v.note ? ` · ${v.note}` : ""}`}</Muted>
            </View>
            {v.version === personality.active_version
              ? <Tag tone="ok">current</Tag>
              : <Button small tone="ghost" title="Restore" label={`Restore version ${v.version}`} onPress={() => void run(() => runtime.personalities.restore(id, v.version), `Version ${v.version} restored as a new version.`)} />}
          </View>
        ))}
      </View>
    </Panel>
  );
}

const s = StyleSheet.create({
  pad: { padding: 12, paddingBottom: 40 },
  area: { minHeight: 70, textAlignVertical: "top", marginBottom: 10 },
  block: { gap: 4 },
  group: { gap: 6, paddingTop: 10, marginTop: 6, borderTopWidth: 1, borderTopColor: color.line },
  rule: { ...font.small, color: color.text },
  preview: { ...font.small, fontFamily: "Menlo", color: color.text, backgroundColor: "rgba(238,247,254,0.8)", padding: 8, borderRadius: 6 },
  version: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 },
});
