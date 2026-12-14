/* Tools on the iPhone (contracts/tools-spec.md): the approval card a tool call waits on, the record
   of each call in a conversation, and the per-agent permissions editor. The rules are in core; this
   only shows them and passes on the person's answer. */
import {
  type ApprovalRequest, effectiveGrant, type GrantMode, grantChoices, type Message, parseToolRecord, REASON_TEXT, RISK_LABEL,
  type ToolDefinition, type ToolGrant,
} from "@fortress/core";
import { type ReactElement, useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useApp } from "../context.ts";
import { Button, Choice, Field, Muted, Panel, SectionLabel, Tag } from "../ui/kit.tsx";
import { color, font } from "../ui/theme.ts";

const GRANT_LABEL: Record<GrantMode, string> = { allow: "Allow", ask: "Ask first", deny: "Don't allow" };
const args = (a: unknown) => (a && typeof a === "object" && Object.keys(a).length ? JSON.stringify(a, null, 1).replace(/\n\s*/g, " ") : "no arguments");

/* A pending call: what it is, why it asks, the exact arguments, and the two answers. */
export function ApprovalCard({ request, onAnswer }: { request: ApprovalRequest; onAnswer: (allow: boolean) => void }) {
  const t = request.tool;
  const where = t.origin.kind === "mcp" ? ` · from ${t.origin.serverName}` : "";
  return (
    <View style={s.approval} accessibilityLabel={`Approve ${t.title}?`}>
      <Text style={s.approvalTitle} accessibilityRole="header">Allow “{t.title}”?</Text>
      <Text style={s.body}>{RISK_LABEL[t.risk]}{where}. Asking because {REASON_TEXT[request.reason]}.</Text>
      <Text style={s.code} selectable accessibilityLabel="Arguments">{args(request.arguments)}</Text>
      <View style={s.row}>
        <Button small tone="primary" title="Allow once" onPress={() => onAnswer(true)} />
        <Button small tone="ghost" title="Don't allow" onPress={() => onAnswer(false)} />
      </View>
    </View>
  );
}

const STATUS: Record<string, { text: string; tone: "ok" | "amber" | undefined }> = {
  ok: { text: "ran", tone: "ok" },
  denied: { text: "not allowed", tone: "amber" },
  error: { text: "failed", tone: "amber" },
};

/* One recorded call in the thread; the result is folded away. */
export function ToolCall({ message }: { message: Message }) {
  const [open, setOpen] = useState(false);
  const r = parseToolRecord(message.content);
  if (!r) return null;
  const st = STATUS[r.status] ?? { text: r.status, tone: undefined };
  return (
    <View style={s.call} accessibilityLabel={`Tool ${r.title}: ${st.text}`}>
      <View style={s.row}>
        <Text style={s.callTitle}>⚙ {r.title}</Text>
        <Tag tone={st.tone}>{st.text}{r.approved ? " · you allowed it" : ""}</Tag>
      </View>
      <Text style={s.small} numberOfLines={open ? undefined : 1}>{args(r.arguments)}</Text>
      <Button small tone="ghost" title={open ? "Hide result" : "Show result"} label={`${open ? "Hide" : "Show"} result of ${r.title}`} onPress={() => setOpen((o) => !o)} />
      {open && <Text style={s.code} selectable>{r.output}</Text>}
    </View>
  );
}

/* What one personality's agent may do with each tool. */
export function ToolPermissions({ agentId, name }: { agentId: string; name: string }) {
  const { runtime, version } = useApp();
  const [tools, setTools] = useState<ToolDefinition[]>([]);
  const [grants, setGrants] = useState<Map<string, GrantMode>>(new Map());

  const load = useCallback(async () => {
    setTools(await runtime.toolCatalog());
    setGrants(new Map((await runtime.store.listToolGrants(agentId)).map((g: ToolGrant) => [g.tool_id, g.mode])));
  }, [runtime, agentId]);

  useEffect(() => {
    void load();
  }, [load, version]);

  const set = async (tool: ToolDefinition, mode: GrantMode) => {
    await runtime.store.putToolGrant({ agent_id: agentId, tool_id: tool.id, mode, updated_at: new Date().toISOString() });
    await load();
  };

  const row = (t: ToolDefinition) => (
    <View key={t.id} style={s.tool}>
      <Text style={s.callTitle}>{t.title}</Text>
      <Text style={s.small} numberOfLines={3}>{RISK_LABEL[t.risk]}. {t.description}</Text>
      <Choice label={`${t.title} for ${name}`} value={effectiveGrant(t, grants.get(t.id))}
        options={grantChoices(t.risk).map((m) => ({ value: m, label: GRANT_LABEL[m] }))} onChange={(m) => void set(t, m)} />
    </View>
  );
  const servers = new Map<string, { name: string; tools: ToolDefinition[] }>();
  for (const t of tools) {
    if (t.origin.kind !== "mcp") continue;
    const g = servers.get(t.origin.serverId) ?? { name: t.origin.serverName, tools: [] };
    g.tools.push(t);
    servers.set(t.origin.serverId, g);
  }

  return (
    <Panel label={`Tools for ${name}`}>
      <SectionLabel>Tools</SectionLabel>
      <Muted small>
        What {name} may do when a model that can call tools answers. Deleting, communicating, spending and running programs always ask
        you first. When a message uses library passages or a tool's outside results, every call asks, since that material could carry
        instructions. Tools from tool servers are off until you turn them on here.
      </Muted>
      {tools.filter((t) => t.origin.kind === "builtin").map(row)}
      {[...servers.entries()].map(([id, g]) => (
        <ServerTools key={id} server={g.name} tools={g.tools} on={g.tools.filter((t) => effectiveGrant(t, grants.get(t.id)) !== "deny").length} row={row} />
      ))}
    </Panel>
  );
}

/* One server's tools, folded away: a server may bring hundreds. */
function ServerTools({ server, tools, on, row }: { server: string; tools: ToolDefinition[]; on: number; row: (t: ToolDefinition) => ReactElement }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = q ? tools.filter((t) => `${t.name} ${t.title} ${t.description}`.toLowerCase().includes(q)) : tools;
  return (
    <View style={s.server} accessibilityLabel={`Tools from ${server}`}>
      <Text style={s.callTitle}>From {server}</Text>
      <Muted small>{`${tools.length} tools, ${on} on`}</Muted>
      <Button small title={open ? "Hide" : "Show tools"} label={`${open ? "Hide" : "Show"} tools from ${server}`} onPress={() => setOpen(!open)} />
      {open && tools.length > 12 && <Field label={`Find a tool from ${server}`} value={query} onChangeText={setQuery} placeholder="Find a tool" />}
      {open && shown.map(row)}
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  body: { ...font.body, color: color.text },
  small: { ...font.small, color: color.muted },
  code: { fontFamily: "Menlo", fontSize: 12, color: color.ice, backgroundColor: color.well, borderRadius: 6, padding: 8 },
  approval: { gap: 8, padding: 12, borderWidth: 1.5, borderColor: color.amber, borderRadius: 10, backgroundColor: "rgba(255,248,235,0.97)" },
  approvalTitle: { ...font.body, fontWeight: "700", color: color.ice },
  call: { alignSelf: "flex-start", maxWidth: "92%", gap: 4, padding: 8, borderWidth: 1, borderStyle: "dashed", borderColor: color.lineHi, borderRadius: 8, backgroundColor: "rgba(236,246,254,0.9)" },
  callTitle: { ...font.body, fontWeight: "600", color: color.ice },
  tool: { gap: 4, paddingVertical: 6, borderTopWidth: 1, borderTopColor: color.line },
  server: { gap: 6, paddingVertical: 8, borderTopWidth: 1, borderTopColor: color.lineHi },
});
