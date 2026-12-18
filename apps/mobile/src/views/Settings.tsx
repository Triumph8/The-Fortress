/* Settings: network switches, AI providers (Apple's on-device model, test provider, LM Studio or
   another OpenAI-compatible server on your network), on-device MLX models, where data is kept, the audit log and what
   this build runs on. Same rules and wording as the web app, including export, import and erase
   of all data through the iPhone's share sheet and file picker. */
import {
  APP_VERSION, type AuditEvent, type BundleData, classifyEndpoint, type ImportCounts, LegacyImportError, type LegacyNote, type MergeStrategy,
  NETWORK_SETTINGS, PROGRESSION_SETTING, type ResponseSchema, type Settings,
} from "@fortress/core";
import { BundleReadError } from "@fortress/storage";
import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, type ScrollViewInstance, StyleSheet, Text, TextInput, View } from "react-native";
import type { BuildInfo } from "../build-info.ts";
import { errorText, fileStamp, useApp } from "../context.ts";
import { languageName } from "../embeddings.ts";
import type { ProviderView } from "../runtime.ts";
import { Button, Choice, Confirm, Field, Muted, Notice, Panel, SectionLabel, SwitchRow, Tag, styles as kit } from "../ui/kit.tsx";
import { OnDeviceModels } from "./OnDeviceModels.tsx";
import { ToolServers } from "./ToolServers.tsx";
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
      <ProgressSwitch />
      <Providers />
      <OnDeviceModels />
      <ToolServers />
      <Data />
      <Audit />
      <Build />
      <Text style={s.version}>v{APP_VERSION} · prototype</Text>
    </ScrollView>
  );
}

function ProgressSwitch() {
  const { settings, set } = useSettings();
  if (!settings) return null;
  return (
    <Panel label="Progress tracking">
      <SectionLabel>Progress tracking</SectionLabel>
      <SwitchRow
        title="Progress tracking" hint="Tracks, skills and quests for anything you choose, and System sessions in Command where the Fortress acts as your guide. Off by default; switching it off keeps your records."
        value={settings[PROGRESSION_SETTING] === true} onChange={(v) => void set(PROGRESSION_SETTING, v)}
      />
    </Panel>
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
        title="Internet" hint="Servers outside your network. Needed only to download on-device models."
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
  const toolCalling = async (p: ProviderView, on: boolean) => {
    await runtime.saveProvider({ ...p.config, options: { ...p.config.options, tool_calling: on } });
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
            {p.config.kind === "openai-compatible" && (
              <SwitchRow
                label={`Tool calling for ${p.config.display_name}`} title="Tool calling" value={p.config.options.tool_calling === true}
                onChange={(on) => void toolCalling(p, on)}
                hint="Let the model use tools (search, memory). Works only if the loaded model supports tool calls; calls that change data still ask you."
              />
            )}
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

type Pending = { name: string; data: BundleData; legacy?: { notes: LegacyNote[]; report: string[]; appVersion: string } };

function Data() {
  const { runtime, changed } = useApp();
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [strategy, setStrategy] = useState<MergeStrategy>("skip");
  const [result, setResult] = useState<ImportCounts | null>(null);
  const [wiping, setWiping] = useState(false);
  const [wipeText, setWipeText] = useState("");

  const exportNow = async () => {
    setMessage(null);
    try {
      if (!runtime.files) throw new Error("Sharing is not available in this build.");
      await runtime.files.share(await runtime.exportBundle(), `fortress-${fileStamp()}.fortress`, "application/zip");
      setMessage("Export created.");
      changed();
    } catch (e) {
      setMessage(`Export failed: ${errorText(e)}`);
    }
  };

  const choose = async () => {
    setResult(null);
    setPending(null);
    setMessage(null);
    try {
      if (!runtime.files) throw new Error("Choosing files is not available in this build.");
      const file = (await runtime.files.pick({ multiple: false }))?.[0];
      if (!file) return;
      const legacy = await runtime.readLegacyExport(file.bytes);
      const parsed = legacy ? legacy.parsed : await runtime.readBundle(file.bytes);
      if (!parsed.ok) {
        const where = parsed.error.line ? ` (${parsed.error.file}, line ${parsed.error.line})` : ` (${parsed.error.file})`;
        return setMessage(`This file cannot be imported: ${parsed.error.message}${where}. Nothing was changed.`);
      }
      setPending({ name: file.name, data: parsed.data, ...(legacy ? { legacy: { notes: legacy.notes, report: legacy.report, appVersion: legacy.appVersion } } : {}) });
    } catch (e) {
      setMessage(e instanceof BundleReadError || e instanceof LegacyImportError ? e.message : `Could not read the file: ${errorText(e)}`);
    }
  };

  const importNow = async () => {
    if (!pending) return;
    try {
      if (pending.legacy) {
        const r = await runtime.importLegacy(pending.data, pending.legacy.notes, pending.legacy.appVersion, strategy);
        setResult(r.counts);
        const indexed = r.notes.filter((o) => o.kind === "imported").length;
        if (r.notes.length) setMessage(`${indexed} of ${r.notes.length} old knowledge note${r.notes.length === 1 ? "" : "s"} added to the library${indexed < r.notes.length ? " (the rest were duplicates or could not be read; see Library)" : ""}.`);
      } else {
        setResult(await runtime.importBundle(pending.data, strategy));
      }
      setPending(null);
      changed();
    } catch (e) {
      setMessage(`Import failed and nothing was changed: ${errorText(e)}`);
    }
  };

  const wipeNow = async () => {
    await runtime.wipe();
    setWiping(false);
    setWipeText("");
    setResult(null);
    setPending(null);
    setMessage("All data was deleted.");
    changed();
  };

  return (
    <Panel label="Your data">
      <SectionLabel>Your data</SectionLabel>
      <Muted small>
        {runtime.storage.persistent
          ? "Stored on this iPhone, in the app's private storage. The app itself synchronises nothing. Your iPhone's own backups (iCloud or a computer) include app data unless you turn this app off in the backup settings."
          : "Kept in memory only: it is lost when the app closes."}
        {runtime.storage.note ? ` ${runtime.storage.note}` : ""}
      </Muted>
      <Muted small>
        Export makes a .fortress file you can keep, inspect (it is a zip of JSON lines plus your original documents) or import later, here or in
        the web app; the share sheet lets you save it to Files or send it where you choose. Exports never contain the audit log, and provider
        settings are always imported switched off. An export from the old Fortress app (v0.1 or v0.2, a .json file) can be imported here too.
      </Muted>
      <View style={[kit.row, s.top]}>
        <Button small title="Export everything" onPress={() => void exportNow()} />
        <Button small title="Import a file…" onPress={() => void choose()} />
        <Button small tone="ghost" title="Delete all data…" onPress={() => setWiping(true)} />
      </View>
      {message ? <Notice>{message}</Notice> : null}
      {pending && (
        <View style={s.box} accessibilityLabel="Import preview">
          <Text style={s.body}>
            {`${pending.name}${pending.legacy ? ` is an export from The Fortress v${pending.legacy.appVersion}. It converts to` : " contains"} ${bundleSummary(pending.data)}${pending.legacy?.notes.length ? `, plus ${pending.legacy.notes.length} knowledge note${pending.legacy.notes.length === 1 ? "" : "s"} for the library` : ""}.`}
          </Text>
          {pending.legacy?.report.map((r) => <Muted key={r} small>{`• ${r}`}</Muted>)}
          <Choice label="When an item already exists" value={strategy} onChange={setStrategy}
            options={[{ value: "skip", label: "Keep mine (skip it)" }, { value: "replace", label: "Replace mine with the file's" }]} />
          <View style={kit.row}>
            <Button small tone="primary" title="Import" onPress={() => void importNow()} />
            <Button small tone="ghost" title="Cancel" label="Cancel import" onPress={() => setPending(null)} />
          </View>
        </View>
      )}
      {result && (
        <Text style={s.body} accessibilityLabel="Import result">
          {`Imported: ${Object.entries(result).filter(([, c]) => c.inserted + c.replaced + c.skipped > 0).map(([t, c]) => `${t.replace(/_/g, " ")} ${c.inserted} new, ${c.replaced} replaced, ${c.skipped} skipped`).join("; ") || "nothing"}.`}
        </Text>
      )}
      {wiping && (
        <View style={kit.confirm} accessibilityLabel="Confirm delete all">
          <Text style={[kit.noticeText, { color: color.danger }]}>
            This permanently deletes every conversation, memory, library document, personality, provider, setting and audit entry on this iPhone.
            Export first if you want a copy. Type delete to confirm.
          </Text>
          <TextInput accessibilityLabel="Type delete to confirm" value={wipeText} onChangeText={setWipeText} style={kit.input} autoCapitalize="none" autoCorrect={false} />
          <View style={kit.row}>
            <Button small tone="danger" title="Delete everything" disabled={wipeText.trim().toLowerCase() !== "delete"} onPress={() => void wipeNow()} />
            <Button small tone="ghost" title="Cancel" label="Cancel delete all" onPress={() => { setWiping(false); setWipeText(""); }} />
          </View>
        </View>
      )}
    </Panel>
  );
}

const LABELS: Record<string, [string, string]> = {
  conversations: ["conversation", "conversations"], messages: ["message", "messages"], memories: ["memory", "memories"],
  provider_configs: ["provider", "providers"], settings: ["setting", "settings"], personalities: ["personality", "personalities"],
  personality_versions: ["personality version", "personality versions"], collections: ["collection", "collections"],
  documents: ["document", "documents"], chunks: ["passage", "passages"], source_notes: ["source note", "source notes"],
  retrieval_events: ["retrieval record", "retrieval records"], conversation_settings: ["conversation setting", "conversation settings"],
};
function bundleSummary(data: BundleData) {
  const parts = Object.entries(LABELS).map(([k, [one, many]]) => [(data[k as keyof BundleData] as unknown[]).length, one, many] as const).filter(([n]) => n > 0);
  const originals = Object.keys(data.originals).length;
  if (originals) parts.push([originals, "original file", "original files"]);
  return parts.length ? parts.map(([n, one, many]) => `${n} ${n === 1 ? one : many}`).join(", ") : "no data";
}

const describe = (e: AuditEvent) => {
  const d = e.detail as Record<string, unknown>;
  if (e.kind === "egress" && d.outcome === "redirected") return `Redirected ${d.method} ${d.url} → ${d.to} (${d.purpose}${d.status ? `, ${d.status}` : ""})`;
  if (e.kind === "egress") return `${d.outcome === "blocked" ? "Blocked" : d.outcome === "sent" ? "Sent" : "Failed"} ${d.method} ${d.url} (${d.purpose}${d.status ? `, ${d.status}` : ""}${d.error && d.outcome !== "blocked" ? `, ${d.error}` : ""})`;
  if (e.kind === "data" && d.action === "embedding-download") {
    const what: Record<string, string> = {
      requested: "download requested from Apple (iOS makes it)", downloaded: "downloaded", "not-available": "Apple had nothing to download",
      failed: `download failed (${d.error})`, blocked: "download blocked: Internet is switched off",
    };
    return `Apple's ${languageName(String(d.language))} embedding: ${what[String(d.outcome)] ?? d.outcome}`;
  }
  if (e.kind === "data" && d.action === "audit-cleared") return `Audit log cleared by you (${d.removed} entr${d.removed === 1 ? "y" : "ies"} deleted; the last export's record was kept)`;
  if (e.kind === "data") return `Data ${d.action}${d.strategy ? ` (${d.strategy})` : ""}`;
  return JSON.stringify(d);
};

function Audit() {
  const { runtime, version, changed } = useApp();
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [cleared, setCleared] = useState<string | null>(null);
  useEffect(() => {
    const load = () => void runtime.store.listAudit(50).then(setEvents);
    load();
    return runtime.onAudit(load);
  }, [runtime, version]);
  return (
    <Panel label="Audit log">
      <SectionLabel>Audit log</SectionLabel>
      <Muted small>Every network request (sent, failed or blocked) and every export, import and deletion. Newest first.</Muted>
      {events.length > 0 && (
        <Confirm title="Clear audit log…" label="Clear audit log" confirm="Clear audit log" warning="Clear the audit log? Deletes every entry except the record of your last export, which the Dashboard uses for its backup reminder, and adds one entry saying the log was cleared. This cannot be undone."
          onConfirm={async () => {
            try {
              const n = await runtime.clearAudit();
              setCleared(`Audit log cleared: ${n} entr${n === 1 ? "y" : "ies"} deleted.`);
              changed();
            } catch (e) {
              setCleared(`Could not clear the audit log: ${errorText(e)}`);
            }
          }} />
      )}
      {cleared ? <Notice>{cleared}</Notice> : null}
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

function documentsText(st: BuildInfo["documents"]): string {
  if (!st) return "not in this build: PDFs and images are kept for later";
  if ("error" in st) return `could not check: ${st.error}`;
  return `PDF text and text recognition on this iPhone · ${st.languages.length} recognition languages`;
}

function embeddingsText(st: BuildInfo["embeddings"], ctx: BuildInfo["contextual"] = null): string {
  if (!st) return "not in this build: semantic search needs a local server";
  if ("error" in st) return `could not check: ${st.error}`;
  const base = st.length ? `built into iOS: ${st.map((l) => languageName(l.code)).join(", ")}` : "none built into this iPhone's iOS";
  if (!ctx) return base;
  if ("error" in ctx) return `${base} · Apple contextual: could not check (${ctx.error})`;
  if (!ctx.length) return base; // a build without the contextual embedding
  const ready = ctx.filter((l) => l.assets);
  return `${base} · Apple contextual: ${ready.length ? `downloaded for ${ready.map((l) => languageName(l.code)).join(", ")}` : "available to download (Library → Semantic search)"}`;
}

const MLX_REASON: Record<string, string> = {
  simulator: "not available in the Simulator: runs on the iPhone itself",
  "no-metal": "not available: this iPhone's GPU cannot run it",
  "ios-too-old": "not available: needs iOS 17 or later",
};

function mlxText(st: BuildInfo["mlx"]): string {
  if (!st) return "not in this build";
  if (st.availability === "available") return `available${st.memoryBytes ? ` · ${Math.round(st.memoryBytes / (1024 * 1024)).toLocaleString()} MB of memory free for the app` : ""}`;
  if (st.availability === "error") return `could not check: ${st.reason}`;
  return MLX_REASON[st.reason ?? ""] ?? `not available (${st.reason ?? "no reason given"})`;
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
    ["Documents (PDF, OCR)", documentsText(info.documents)],
    ["Sentence embeddings", embeddingsText(info.embeddings, info.contextual)],
    ["MLX models", mlxText(info.mlx)],
    ["Image generation", mlxText(info.images ?? null)],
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
  box: { gap: 6, paddingTop: 10, marginTop: 10, borderTopWidth: 1, borderTopColor: color.line },
  body: { ...font.small, color: color.text, marginTop: 6 },
  form: { marginTop: 12, gap: 6 },
  audit: { borderTopWidth: 1, borderTopColor: color.line, paddingVertical: 6 },
  when: { ...font.small, fontSize: 11.5, color: color.muted },
  what: { ...font.small, color: color.text },
  version: { ...font.small, color: color.muted, textAlign: "center", marginVertical: 16 },
});
