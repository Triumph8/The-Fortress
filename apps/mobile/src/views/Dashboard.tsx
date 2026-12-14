/* Dashboard (decision D9): how the Fortress is doing on this iPhone, at a glance. Reads only;
   the actions live in Settings and the Library. */
import { providerStatusText, type SystemStatus } from "@fortress/core";
import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { errorText, formatBytes, formatWhen, useApp } from "../context.ts";
import { Button, Fact, Muted, Notice, Panel, SectionLabel, Tag, styles as kit } from "../ui/kit.tsx";
import { color, font } from "../ui/theme.ts";

const LOCALITY_LABEL: Record<string, string> = { "on-device": "On this iPhone", "local-network": "Local network", internet: "Internet" };
const TONE = { ok: "ok", warn: "amber", off: undefined } as const;

export function DashboardScreen() {
  const { runtime, version } = useApp();
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const load = useCallback(async () => {
    setChecking(true);
    try {
      setStatus(await runtime.status());
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setChecking(false);
    }
  }, [runtime]);

  useEffect(() => {
    void load();
  }, [load, version]);

  if (!status) {
    return <ScrollView style={kit.fill} contentContainerStyle={s.pad}>{error ? <Notice tone="danger">{error}</Notice> : <Muted>Checking…</Muted>}</ScrollView>;
  }
  const st = status.stats;
  const d = st.documents;

  return (
    <ScrollView style={kit.fill} contentContainerStyle={s.pad}>
      <Panel label="Needs attention">
        <SectionLabel>Needs attention</SectionLabel>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {status.attention.length === 0 ? <Muted>Nothing needs your attention.</Muted> : status.attention.map((a) => (
          <View key={a.text} style={s.point} accessibilityLabel={a.text}>
            <View style={[s.dot, a.level === "warn" ? s.warn : s.info]} />
            <Text style={s.body}>{a.text}</Text>
          </View>
        ))}
        <View style={kit.row}>
          <Button small title={checking ? "Checking…" : "Check again"} onPress={() => void load()} disabled={checking} />
          <Muted small>{`Checked ${formatWhen(status.at)}`}</Muted>
        </View>
      </Panel>

      <Panel label="Models">
        <SectionLabel>Models</SectionLabel>
        {status.providers.length === 0 ? <Muted>No model provider yet. Add one in Settings.</Muted> : null}
        {status.providers.map((p) => {
          const t = providerStatusText(p);
          return (
            <View key={p.config.id} style={s.provider} accessibilityLabel={`Model ${p.config.display_name}`}>
              <Text style={s.name}>{p.config.display_name}</Text>
              <View style={kit.row}>
                <Tag>{LOCALITY_LABEL[p.locality] ?? p.locality}</Tag>
                <Tag tone={TONE[t.tone]}>{t.text}</Tag>
              </View>
            </View>
          );
        })}
      </Panel>

      <Panel label="Network">
        <SectionLabel>Network</SectionLabel>
        <Fact label="Local network">{status.network.localNetwork ? "On" : "Off"}</Fact>
        <Fact label="Internet">{status.network.internet ? "On" : "Off"}</Fact>
        <Fact label="Tool servers">
          {status.toolServers.length === 0 ? "None" : status.toolServers.map((t) => `${t.name} (${t.enabled ? `${t.tools} tools` : "off"})`).join(", ")}
        </Fact>
        <Muted small>Change these in Settings. Every request is in the audit log.</Muted>
      </Panel>

      <Panel label="Storage">
        <SectionLabel>Storage</SectionLabel>
        <Fact label="Where">{status.storage.persistent ? "On this iPhone, in the app's private storage" : "In memory only"}</Fact>
        <Fact label="Database">{st.databaseBytes === null ? "Unknown size" : formatBytes(st.databaseBytes)}</Fact>
        <Fact label="Original files">{formatBytes(st.originalsBytes)}</Fact>
        <Fact label="Conversations">{`${st.conversations} (${st.messages} messages)`}</Fact>
        <Fact label="Memories">{`${st.memories.confirmed} confirmed, ${st.memories.pending} to review, ${st.memories.archived} archived`}</Fact>
      </Panel>

      <Panel label="Library index">
        <SectionLabel>Library index</SectionLabel>
        <Fact label="Documents">{`${d.total} in ${st.collections} collections`}</Fact>
        <Fact label="Read in full">{String(d.indexed)}</Fact>
        <Fact label="Partly read · need OCR · unreadable">{`${d.partial} · ${d.needs_ocr} · ${d.failed}`}</Fact>
        <Fact label="Keyword index">{`${st.keywordIndexed} of ${st.chunks} passages`}</Fact>
        <Fact label="Semantic index">
          {status.semantic.available ? `${Math.min(status.semantic.indexed, st.chunks)} of ${st.chunks} passages` : status.semantic.reason}
        </Fact>
      </Panel>

      <Panel label="Backup">
        <SectionLabel>Backup</SectionLabel>
        <Fact label="Last full export">
          {status.backup.lastExportAt ? `${formatWhen(status.backup.lastExportAt)} (${status.backup.daysSince === 0 ? "today" : `${status.backup.daysSince} days ago`})` : "Never"}
        </Fact>
        <Muted small>
          An export (Settings → Your data) is a file with everything, which you keep. Your iPhone's own backups (iCloud or a computer) also
          include the app's data, unless you turn this app off in the backup settings.
        </Muted>
      </Panel>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  pad: { padding: 12, paddingBottom: 40, gap: 12 },
  point: { flexDirection: "row", alignItems: "flex-start", gap: 8, paddingVertical: 4 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 6 },
  warn: { backgroundColor: color.amber },
  info: { backgroundColor: color.muted },
  body: { ...font.body, color: color.text, flex: 1 },
  provider: { gap: 4, paddingVertical: 6, borderTopWidth: 1, borderTopColor: color.line },
  name: { ...font.body, fontWeight: "600", color: color.ice },
});
