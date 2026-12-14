/* Settings → Tool servers on the iPhone: MCP servers the agents may use (contracts/tools-spec.md
   §9). Same rules and wording as the browser app. On the iPhone a server is another computer on
   your network (for example REA on your PC), so it counts as Local network. */
import { classifyEndpoint, mcpRisk, type McpServer, RISK_CLASSES, RISK_LABEL, type RiskClass } from "@fortress/core";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { errorText, useApp } from "../context.ts";
import { Button, Choice, Field, Muted, Notice, Panel, SectionLabel, SwitchRow, Tag } from "../ui/kit.tsx";
import { color, font } from "../ui/theme.ts";

const LOCALITY_LABEL: Record<string, string> = { "on-device": "On this device", "local-network": "Local network", internet: "Internet" };
const RISK_OPTIONS = RISK_CLASSES.map((r) => ({ value: r, label: RISK_LABEL[r] }));

export function ToolServers() {
  const { runtime, version, changed } = useApp();
  const [servers, setServers] = useState<McpServer[]>([]);
  const [status, setStatus] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => setServers(await runtime.store.listMcpServers()), [runtime]);
  useEffect(() => {
    void load();
  }, [load, version]);

  const check = async (s: McpServer) => {
    setBusy(s.id);
    try {
      const { server, info } = await runtime.checkMcpServer(s.id);
      setStatus((m) => ({ ...m, [s.id]: { ok: true, text: `${server.tools.length} tool${server.tools.length === 1 ? "" : "s"} from ${info.name} ${info.version}`.trim() } }));
    } catch (e) {
      setStatus((m) => ({ ...m, [s.id]: { ok: false, text: errorText(e) } }));
    } finally {
      setBusy(null);
      changed();
    }
  };

  const setRisk = async (s: McpServer, tool: string, risk: RiskClass) => {
    await runtime.updateMcpServer(s.id, { tool_risks: { ...s.tool_risks, [tool]: risk } });
    changed();
  };

  return (
    <Panel label="Tool servers">
      <SectionLabel>Tool servers</SectionLabel>
      <Muted small>
        Programs that offer tools over MCP, such as REA on your computer. A server is contacted only while its Network switch is on,
        and only when you check its tools or an agent uses one. Each tool asks you first until you allow it under Personality → Tools;
        tools that delete, communicate, spend or change the system always ask. What tools return is treated as outside material.
      </Muted>
      {servers.length === 0 && <Muted small>No tool server yet.</Muted>}
      {servers.map((s) => {
        const st = status[s.id];
        return (
          <View key={s.id} style={st_.server} accessibilityLabel={`Tool server ${s.name}`}>
            <Text style={st_.strong}>{s.name}</Text>
            <View style={st_.tags}>
              <Tag tone="cyan">{LOCALITY_LABEL[classifyEndpoint(s.endpoint)] ?? "Unknown"}</Tag>
              <Tag {...(s.enabled ? { tone: "ok" as const } : {})}>{s.enabled ? "on" : "off"}</Tag>
              <Tag>{`${s.tools.length} tool${s.tools.length === 1 ? "" : "s"}`}</Tag>
            </View>
            <Muted small>{s.endpoint}</Muted>
            {st && (st.ok ? <Muted small>{st.text}</Muted> : <Notice>{st.text}</Notice>)}
            {s.tools.length === 0 && <Muted small>No tools fetched yet: use Check tools.</Muted>}
            {open === s.id && s.tools.map((t) => (
              <View key={t.name} style={st_.tool}>
                <Text style={st_.strong}>{t.title ?? t.annotations?.title ?? t.name}</Text>
                {t.description ? <Text style={[font.small, { color: color.muted }]} numberOfLines={3}>{t.description}</Text> : null}
                <Choice label={`Risk of ${t.name}`} options={RISK_OPTIONS} value={mcpRisk(t, s.tool_risks[t.name])} onChange={(r) => void setRisk(s, t.name, r)} />
              </View>
            ))}
            <SwitchRow
              title="Enabled" label={`Enable ${s.name}`} hint="Its tools are offered to agents only while it is on."
              value={s.enabled} onChange={(on) => void runtime.updateMcpServer(s.id, { enabled: on }).then(changed)}
            />
            <View style={st_.row}>
              <Button small title={busy === s.id ? "Checking…" : "Check tools"} label={`Check tools of ${s.name}`} disabled={busy === s.id} onPress={() => void check(s)} />
              {s.tools.length > 0 && <Button small title={open === s.id ? "Hide tools" : "Show tools"} onPress={() => setOpen(open === s.id ? null : s.id)} />}
              {confirming === s.id ? (
                <>
                  <Button small tone="danger" title="Remove" label={`Remove ${s.name}`} onPress={() => void runtime.removeMcpServer(s.id).then(() => { setConfirming(null); changed(); })} />
                  <Button small tone="ghost" title="Cancel" onPress={() => setConfirming(null)} />
                </>
              ) : (
                <Button small tone="ghost" title="Remove…" onPress={() => setConfirming(s.id)} />
              )}
            </View>
          </View>
        );
      })}
      <View style={[st_.row, st_.top]}>
        <Button small title={adding ? "Cancel" : "Add a tool server…"} onPress={() => setAdding((a) => !a)} />
      </View>
      {adding && <AddToolServer onDone={() => { setAdding(false); changed(); }} />}
    </Panel>
  );
}

function AddToolServer({ onDone }: { onDone: () => void }) {
  const { runtime } = useApp();
  const [name, setName] = useState("REA");
  const [endpoint, setEndpoint] = useState("");
  const [error, setError] = useState<string | null>(null);
  let locality: string | null = null;
  try {
    const u = new URL(endpoint.trim());
    if (u.protocol === "http:" || u.protocol === "https:") locality = classifyEndpoint(endpoint.trim());
  } catch {
    locality = null;
  }
  const submit = async () => {
    if (!locality) return setError("Enter a full http:// or https:// address, such as http://192.168.1.20:3000/mcp.");
    if (!name.trim()) return setError("Give the server a name.");
    await runtime.addMcpServer(name.trim(), endpoint.trim());
    onDone();
  };
  return (
    <View style={st_.form} accessibilityLabel="Add a tool server">
      <Muted small>
        The server's MCP address (Streamable HTTP). On the iPhone, "localhost" is the phone itself: use your computer's address on your
        network. Servers that only run as a command on a computer (stdio) are not supported.
      </Muted>
      <Field label="Name" value={name} onChangeText={setName} maxLength={100} />
      <Field
        label="Address" value={endpoint} onChangeText={setEndpoint} keyboardType="url" placeholder="http://192.168.1.20:3000/mcp"
        hint={locality ? `Counts as: ${LOCALITY_LABEL[locality]}. It is only contacted while that switch is on.` : "For example http://192.168.1.20:3000/mcp"}
      />
      {error && <Notice>{error}</Notice>}
      <Button tone="primary" title="Add server" onPress={() => void submit()} />
    </View>
  );
}

const st_ = StyleSheet.create({
  server: { borderTopWidth: 1, borderTopColor: color.line, paddingVertical: 10, gap: 6 },
  tool: { paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: color.line, gap: 4 },
  strong: { ...font.body, color: color.ice, fontWeight: "600" },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  top: { marginTop: 10 },
  form: { marginTop: 12, gap: 6 },
});
