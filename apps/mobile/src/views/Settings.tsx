/* Settings: network switches, AI providers (Apple's on-device model, test provider, LM Studio or
   another OpenAI-compatible server on your network), where data is kept, the audit log and what
   this build runs on. Same rules and wording as the
   web app; export, import and erase arrive with the M4 screens. */
import { APP_VERSION, type AuditEvent, classifyEndpoint, NETWORK_SETTINGS, type ResponseSchema, type Settings } from "@fortress/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, type ScrollViewInstance, StyleSheet, Text, View } from "react-native";
import type { BuildInfo } from "../build-info.ts";
import { errorText, useApp } from "../context.ts";
import type { ProviderView } from "../runtime.ts";
import { Button, Field, Muted, Notice, Panel, SectionLabel, SwitchRow, Tag, styles as kit } from "../ui/kit.tsx";
import { color, font } from "../ui/theme.ts";

const LOCALITY_LABEL: Record<string, string> = { "on-device": "On this iPhone", "local-network": "Local network", internet: "Internet" };

function useSettings() {
  const { runtime, version, changed } = useApp();
  const [settings, setSettings] = useState<Settings | null>(null);
  useEffect(() => {
    void runtime.settings().then(setSettings);
  }, [runtime, version]);
  const set = useCallback(async (key: string, value: unknown) => {
    await runtime.store.setSetting(key, value);
    changed();
  }, [runtime, changed]);
  return { settings, set };
}

/* focus "build" scrolls to This build (link: fortress://settings?show=build). */
export function SettingsScreen({ focus }: { focus?: string }) {
  const scroll = useRef<ScrollViewInstance>(null);
  useEffect(() => {
    if (focus === "build") scroll.current?.scrollToEnd({ animated: false });
  }, [focus]);
  return (
    <ScrollView
      ref={scroll} style={kit.fill} contentContainerStyle={s.pad}
      onContentSizeChange={() => { if (focus === "build") scroll.current?.scrollToEnd({ animated: false }); }}
    >
      <Network />
      <Providers />
      <Data />
      <Audit />
      <Build />
      <Text style={s.version}>v{APP_VERSION} · prototype</Text>
    </ScrollView>
  );
}

function Network() {
  const { settings, set } = useSettings();
  if (!settings) return null;
  return (
    <Panel label="Network">
      <SectionLabel>Network</SectionLabel>
      <Muted small>
        The Fortress works offline. Each kind of connection is off until you switch it on, and nothing falls back to a less private
        option if a local model fails. Every request is recorded in the audit log below.
      </Muted>
      <SwitchRow
        title="Local network" hint="Servers on your home network, such as LM Studio on your computer."
        value={settings[NETWORK_SETTINGS.localNetwork] === true} onChange={(v) => void set(NETWORK_SETTINGS.localNetwork, v)}
      />
      <SwitchRow
        title="Internet" hint="Servers outside your network. No feature in this version needs it."
        value={settings[NETWORK_SETTINGS.internet] === true} onChange={(v) => void set(NETWORK_SETTINGS.internet, v)}
      />
    </Panel>
  );
}

const statusOf = (p: ProviderView): { text: string; tone?: "ok" | "amber" } => {
  const st = p.status;
  if (!p.config.enabled) return { text: "Off" };
  if (st.availability === "available") return { text: `Available · ${st.models.length} model${st.models.length === 1 ? "" : "s"}`, tone: "ok" };
  if (st.reason === "policy-blocked") return { text: "Blocked by your network settings", tone: "amber" };
  return { text: st.message ?? st.reason ?? st.availability, tone: "amber" };
};

function Providers() {
  const { runtime, version, changed } = useApp();
  const { settings, set } = useSettings();
  const [providers, setProviders] = useState<ProviderView[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const defaultId = (settings?.default_provider_id as string | null | undefined) ?? null;

  const load = useCallback(() => runtime.providers().then(setProviders).catch((e) => setError(errorText(e))), [runtime]);
  useEffect(() => {
    void load();
  }, [load, version]);

  const hasApple = providers?.some((p) => p.config.kind === "apple-foundation") ?? true;
  const addApple = async () => {
    const c = await runtime.saveProvider({ kind: "apple-foundation", display_name: "Apple on-device model", endpoint: "", enabled: true, options: {} });
    if (!defaultId) await set("default_provider_id", c.id);
    changed();
  };
  const addMock = async () => {
    const c = await runtime.saveProvider({ kind: "mock", display_name: "Test provider (not AI)", endpoint: "", enabled: true, options: {} });
    if (!defaultId) await set("default_provider_id", c.id);
    changed();
  };
  const toggle = async (p: ProviderView) => {
    await runtime.saveProvider({ ...p.config, enabled: !p.config.enabled });
    changed();
  };
  const remove = async (p: ProviderView) => {
    await runtime.store.deleteProviderConfig(p.config.id);
    if (defaultId === p.config.id) await set("default_provider_id", null);
    setConfirming(null);
    changed();
  };

  return (
    <Panel label="AI providers">
      <SectionLabel>AI providers</SectionLabel>
      {error && <Notice>{error}</Notice>}
      {providers?.length === 0 && <Muted small>No provider yet. Your messages are still saved; add one to get replies.</Muted>}
      {providers?.map((p) => {
        const st = statusOf(p);
        return (
          <View key={p.config.id} style={s.provider} accessibilityLabel={p.config.display_name}>
            <Text style={s.strong}>{p.config.display_name}</Text>
            <View style={s.tags}>
              <Tag tone="cyan">{LOCALITY_LABEL[p.locality] ?? p.locality}</Tag>
              <Tag {...(st.tone ? { tone: st.tone } : {})}>{st.text}</Tag>
              {defaultId === p.config.id && <Tag>Default</Tag>}
            </View>
            {p.config.endpoint ? <Muted small>{p.config.endpoint}</Muted> : null}
            {p.status.models.slice(0, 5).map((m) => <Text key={m.id} style={s.model}>{m.id} · context {m.contextWindow.toLocaleString()} tokens</Text>)}
            {p.config.kind === "mock" && <Muted small>Repeats your message back. For testing the app only; it is not AI.</Muted>}
            {p.config.kind === "apple-foundation" && (
              <Muted small>Apple Intelligence's language model, running on this iPhone. What you send it stays on the phone. Small: best for short answers.</Muted>
            )}
            {p.config.kind === "apple-foundation" && p.config.enabled && p.status.availability === "available" && <StructuredTest providerId={p.config.id} />}
            <View style={s.row}>
              <Button small title={p.config.enabled ? "Switch off" : "Switch on"} label={`${p.config.enabled ? "Switch off" : "Switch on"} ${p.config.display_name}`} onPress={() => void toggle(p)} />
              {defaultId !== p.config.id && <Button small title="Make default" onPress={() => void set("default_provider_id", p.config.id)} />}
              {confirming === p.config.id ? (
                <>
                  <Button small tone="danger" title="Remove" label={`Remove ${p.config.display_name}`} onPress={() => void remove(p)} />
                  <Button small tone="ghost" title="Cancel" onPress={() => setConfirming(null)} />
                </>
              ) : (
                <Button small tone="ghost" title="Remove…" onPress={() => setConfirming(p.config.id)} />
              )}
            </View>
          </View>
        );
      })}
      <View style={[s.row, s.top]}>
        <Button small title="Check again" onPress={() => void load()} />
        {runtime.foundationModels && !hasApple && <Button small title="Add Apple on-device model" onPress={() => void addApple()} />}
        <Button small title="Add test provider" onPress={() => void addMock()} />
        <Button small title={adding ? "Cancel" : "Add a model server…"} onPress={() => setAdding((a) => !a)} />
      </View>
      {adding && <AddServer onDone={() => { setAdding(false); changed(); }} />}
    </Panel>
  );
}

/* A fixed structured-output request, so the owner can check guided generation on the device. */
const TEST_PROMPT = "Invent a quiet reading room carved from ice: give it a name, a one-sentence description, a mood, a rating from 1 to 5, up to three tags, and whether it is outdoors.";
const TEST_SCHEMA: ResponseSchema = {
  type: "object",
  properties: {
    name: { type: "string", description: "A short name" },
    description: { type: "string", description: "One sentence" },
    mood: { type: "string", enum: ["calm", "bright", "mysterious"] },
    rating: { type: "integer", minimum: 1, maximum: 5 },
    tags: { type: "array", items: { type: "string" }, maxItems: 3 },
    outdoors: { type: "boolean" },
  },
  required: ["name", "description", "mood", "rating", "tags", "outdoors"],
};

function StructuredTest({ providerId }: { providerId: string }) {
  const { runtime } = useApp();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async () => {
    setBusy(true);
    setResult(null);
    try {
      const r = await runtime.structured(providerId, TEST_PROMPT, TEST_SCHEMA);
      setResult(r.ok ? { ok: true, text: JSON.stringify(r.value, null, 2) } : { ok: false, text: r.message });
    } catch (e) {
      setResult({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={s.form} accessibilityLabel="Structured output test">
      <Button small title={busy ? "Asking the model…" : "Test structured output"} disabled={busy} onPress={() => void run()} />
      {result?.ok && <Text style={s.model}>{result.text}</Text>}
      {result && !result.ok && <Notice>{result.text}</Notice>}
    </View>
  );
}

function AddServer({ onDone }: { onDone: () => void }) {
  const { runtime } = useApp();
  const [name, setName] = useState("LM Studio");
  const [endpoint, setEndpoint] = useState("");
  const [model, setModel] = useState("");
  const [context, setContext] = useState("4096");
  const [error, setError] = useState<string | null>(null);

  let locality: string | null = null;
  try {
    const u = new URL(endpoint.trim());
    if (u.protocol === "http:" || u.protocol === "https:") locality = classifyEndpoint(endpoint.trim());
  } catch {
    locality = null;
  }

  const submit = async () => {
    const cw = Number(context);
    if (!locality) return setError("Enter a full http:// or https:// address.");
    if (!Number.isInteger(cw) || cw < 512 || cw > 2_000_000) return setError("Context size must be a whole number of at least 512.");
    if (!name.trim()) return setError("Give the server a name.");
    await runtime.saveProvider({
      kind: "openai-compatible", display_name: name.trim(), endpoint: endpoint.trim(), enabled: true,
      options: { context_window: cw, ...(model.trim() ? { default_model: model.trim() } : {}) },
    });
    onDone();
  };

  return (
    <View style={s.form} accessibilityLabel="Add a model server">
      <Muted small>
        Any server that speaks the OpenAI chat API, such as LM Studio on your computer. On the iPhone, "localhost" is the phone itself:
        use your computer's address on your network, and in LM Studio turn on serving on the local network.
      </Muted>
      <Field label="Name" value={name} onChangeText={setName} maxLength={100} />
      <Field
        label="Address" value={endpoint} onChangeText={setEndpoint} keyboardType="url" placeholder="http://192.168.1.20:1234/v1"
        hint={locality ? `Counts as: ${LOCALITY_LABEL[locality]}. It is only contacted while that switch is on.` : "Your computer's address, for example http://192.168.1.20:1234/v1"}
      />
      <Field label="Model (optional)" hint="Leave empty to use the first model the server lists." value={model} onChangeText={setModel} />
      <Field label="Context size (tokens)" value={context} onChangeText={setContext} keyboardType="number-pad" />
      {error && <Notice>{error}</Notice>}
      <Button tone="primary" title="Add server" onPress={() => void submit()} />
    </View>
  );
}

function Data() {
  const { runtime } = useApp();
  return (
    <Panel label="Your data">
      <SectionLabel>Your data</SectionLabel>
      <Muted small>
        {runtime.storage.persistent
          ? "Stored on this iPhone, in the app's private storage. The app itself synchronises nothing. Your iPhone's own backups (iCloud or a computer) include app data unless you turn this app off in the backup settings."
          : "Kept in memory only: it is lost when the app closes."}
        {runtime.storage.note ? ` ${runtime.storage.note}` : ""}
      </Muted>
      <Muted small>Export, import and erase come to the iPhone app with the library screens (M4).</Muted>
    </Panel>
  );
}

const describe = (e: AuditEvent) => {
  const d = e.detail as Record<string, unknown>;
  if (e.kind === "egress") return `${d.outcome === "blocked" ? "Blocked" : d.outcome === "sent" ? "Sent" : "Failed"} ${d.method} ${d.url} (${d.purpose}${d.status ? `, ${d.status}` : ""}${d.error && d.outcome !== "blocked" ? `, ${d.error}` : ""})`;
  if (e.kind === "data") return `Data ${d.action}${d.strategy ? ` (${d.strategy})` : ""}`;
  return JSON.stringify(d);
};

function Audit() {
  const { runtime, version } = useApp();
  const [events, setEvents] = useState<AuditEvent[]>([]);
  useEffect(() => {
    const load = () => void runtime.store.listAudit(50).then(setEvents);
    load();
    return runtime.onAudit(load);
  }, [runtime, version]);
  return (
    <Panel label="Audit log">
      <SectionLabel>Audit log</SectionLabel>
      <Muted small>Every network request (sent, failed or blocked). Newest first.</Muted>
      {events.length === 0 ? <Muted small>Nothing yet.</Muted> : events.map((e) => (
        <View key={e.id} style={s.audit}>
          <Text style={s.when}>{new Date(e.at).toLocaleString()}</Text>
          <Text style={s.what}>{describe(e)}</Text>
        </View>
      ))}
    </Panel>
  );
}

const APPLE_REASON: Record<string, string> = {
  "device-not-eligible": "not available: this device can't run Apple Intelligence",
  "apple-intelligence-off": "not available: turn on Apple Intelligence in the iPhone's Settings",
  "model-not-ready": "getting ready: the model is still downloading",
  "ios-too-old": "not available: needs iOS 26 or later",
};

function appleText(st: BuildInfo["appleModel"]): string {
  if (!st) return "not in this build";
  if (st.availability === "available") return `available · context ${(st.contextSize ?? 4096).toLocaleString()} tokens`;
  if (st.availability === "error") return `could not check: ${st.reason}`;
  return APPLE_REASON[st.reason ?? ""] ?? `not available (${st.reason ?? "no reason given"})`;
}

function Build() {
  const { runtime } = useApp();
  const [info, setInfo] = useState<BuildInfo | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    runtime.build?.().then(setInfo, (e: unknown) => setFailed(errorText(e)));
  }, [runtime]);
  if (!runtime.build) return null;
  const rows: [string, string][] = info ? [
    ["JavaScript engine", info.engine],
    ["Text decoding", info.textDecoding === "engine" ? "built into the engine" : info.textDecoding === "app" ? "the app's own decoder" : "not started yet"],
    ["SQLite", info.sqlite],
    ["Full-text search (FTS5)", info.fts5 ? "works" : "missing: the library's keyword search will not work"],
    ["Apple on-device model", appleText(info.appleModel)],
  ] : [];
  return (
    <Panel label="This build">
      <SectionLabel>This build</SectionLabel>
      <Muted small>Checked on this iPhone each time the app starts.</Muted>
      {failed && <Notice>{failed}</Notice>}
      {rows.map(([k, v]) => (
        <View key={k} style={s.fact}>
          <Text style={s.when}>{k}</Text>
          <Text style={s.what}>{v}</Text>
        </View>
      ))}
    </Panel>
  );
}

const s = StyleSheet.create({
  fact: { borderTopWidth: 1, borderTopColor: color.line, paddingVertical: 6 },
  pad: { padding: 12 },
  strong: { ...font.body, color: color.ice, fontWeight: "600" },
  provider: { borderTopWidth: 1, borderTopColor: color.line, paddingVertical: 10, gap: 6 },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  model: { ...font.small, color: color.text, fontFamily: "Menlo" },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  top: { marginTop: 10 },
  form: { marginTop: 12, gap: 6 },
  audit: { borderTopWidth: 1, borderTopColor: color.line, paddingVertical: 6 },
  when: { ...font.small, fontSize: 11.5, color: color.muted },
  what: { ...font.small, color: color.text },
  version: { ...font.small, color: color.muted, textAlign: "center", marginVertical: 16 },
});
