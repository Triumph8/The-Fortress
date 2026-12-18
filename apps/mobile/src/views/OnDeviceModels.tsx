/* Settings → On-device models (M6b): open models that run on this iPhone with MLX. Each one is
   downloaded only when the person taps Download and confirms the size; the download needs the
   Internet switch and goes through the network gateway (recorded in the audit log). Files are
   checked against the sizes and hashes the app ships with before the model can be used. */
import { type MlxCatalogModel, mlxDownloadBytes, type MlxStatus } from "@fortress/providers";
import { NETWORK_SETTINGS } from "@fortress/core";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { errorText, useApp } from "../context.ts";
import type { DownloadJob, ModelState } from "../mlx-models.ts";
import { Button, Muted, Notice, Panel, SectionLabel, Tag } from "../ui/kit.tsx";
import { color, font } from "../ui/theme.ts";

export const megabytes = (n: number) => `${Math.round(n / (1024 * 1024)).toLocaleString()} MB`;

const WHY_NOT: Record<string, string> = {
  simulator: "MLX models cannot run in the iOS Simulator; they run on the iPhone itself. You can still download them here.",
  "no-metal": "This iPhone's GPU cannot run MLX models.",
  "ios-too-old": "MLX models need iOS 17 or later.",
  "not-in-build": "This build of the app does not include MLX.",
};

export function OnDeviceModels() {
  const { runtime, version, changed } = useApp();
  const models = runtime.mlxModels;
  const [states, setStates] = useState<ModelState[] | null>(null);
  const [status, setStatus] = useState<MlxStatus | null>(null);
  const [internet, setInternet] = useState(false);
  const [providerFor, setProviderFor] = useState<Set<string>>(new Set());
  const [jobs, setJobs] = useState<Record<string, DownloadJob>>({});
  const [asking, setAsking] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [message, setMessage] = useState<{ id: string; text: string; tone: "amber" | "danger" } | null>(null);

  const load = useCallback(async () => {
    if (!models) return;
    const [list, st, settings, configs] = await Promise.all([
      models.list(), runtime.mlx?.status() ?? null, runtime.settings(), runtime.store.listProviderConfigs(),
    ]);
    setStates(list);
    setStatus(st);
    setInternet(settings[NETWORK_SETTINGS.internet] === true);
    setProviderFor(new Set(configs.filter((c) => c.kind === "mlx").map((c) => String(c.options.model ?? ""))));
  }, [models, runtime]);

  useEffect(() => {
    void load().catch((e) => setMessage({ id: "", text: errorText(e), tone: "danger" }));
  }, [load, version]);

  useEffect(() => {
    if (!models) return;
    const read = () => setJobs(models.jobs());
    read();
    return models.watch(read);
  }, [models]);

  if (!models) return null;

  const download = async (m: MlxCatalogModel) => {
    setAsking(null);
    setMessage(null);
    const r = await models.start(m.id);
    if (r.ok) setMessage({ id: m.id, text: `${m.title} is downloaded and checked.`, tone: "amber" });
    else if (r.code === "policy-blocked") setMessage({ id: m.id, text: "Blocked: switch on Internet in Network above, then try again.", tone: "amber" });
    else if (r.code !== "cancelled" && r.code !== "busy") setMessage({ id: m.id, text: r.message, tone: "danger" });
    await load();
  };
  const remove = async (m: MlxCatalogModel) => {
    setDeleting(null);
    await models.remove(m.id);
    await load();
    changed();
  };
  const use = async (m: MlxCatalogModel) => {
    const c = await runtime.saveProvider({ kind: "mlx", display_name: `${m.title} · MLX`, endpoint: "", enabled: true, options: { model: m.id } });
    const settings = await runtime.settings();
    if (!settings.default_provider_id) await runtime.store.setSetting("default_provider_id", c.id);
    changed();
  };

  return (
    <Panel label="On-device models">
      <SectionLabel>On-device models</SectionLabel>
      <Muted small>
        Open models that run on this iPhone with MLX: once downloaded, they answer with no network at all. Downloading needs Internet
        switched on, and only happens when you tap Download. Files come from Hugging Face and are checked against the sizes and hashes
        built into the app. They are left out of iPhone backups, and can be deleted here.
      </Muted>
      {status && status.availability !== "available" && <Notice>{WHY_NOT[status.reason ?? ""] ?? `MLX is not available (${status.reason ?? "no reason given"}).`}</Notice>}
      {states?.map(({ model: m, state, bytesOnDisk }) => {
        const job = jobs[m.id];
        const size = mlxDownloadBytes(m);
        const tight = m.runMemoryBytes && status?.memoryBytes && status.memoryBytes < m.runMemoryBytes;
        return (
          <View key={m.id} style={s.model} accessibilityLabel={m.title}>
            <Text style={s.strong}>{m.title}</Text>
            <View style={s.tags}>
              <Tag>{megabytes(size)}</Tag>
              <Tag>{m.license}</Tag>
              {job ? <Tag tone="cyan">Downloading</Tag> : state === "ready" ? <Tag tone="ok">On this iPhone</Tag> : state === "partial" ? <Tag tone="amber">Partly downloaded</Tag> : null}
            </View>
            <Muted small>{m.note}</Muted>
            {tight ? (
              <Notice tone="amber">
                {`May not fit: it needs about ${megabytes(m.runMemoryBytes!)} of memory, and iOS reports ${megabytes(status!.memoryBytes!)} free for the app right now. If it does not fit, iOS closes the app while the model loads; nothing is lost. Closing other apps, or reopening this one so no other model is loaded, frees memory.`}
              </Notice>
            ) : null}
            {job && (
              <Text style={s.progress} accessibilityLabel={`${m.title} download progress`}>
                {megabytes(job.done)} of {megabytes(job.total || size)}
              </Text>
            )}
            {message?.id === m.id && <Notice tone={message.tone}>{message.text}</Notice>}
            {asking === m.id && (
              <View style={s.box}>
                <Text style={s.body}>
                  Download {megabytes(size - (state === "partial" ? Math.min(bytesOnDisk, size) : 0))} from huggingface.co ({m.repo}) over the internet?
                  Use Wi-Fi if your data plan is limited.
                </Text>
                <View style={s.row}>
                  <Button small title="Download" label={`Confirm download of ${m.title}`} onPress={() => void download(m)} />
                  <Button small tone="ghost" title="Cancel" onPress={() => setAsking(null)} />
                </View>
              </View>
            )}
            {deleting === m.id && (
              <View style={s.box}>
                <Text style={s.body}>Delete {m.title} from this iPhone? You can download it again later.</Text>
                <View style={s.row}>
                  <Button small tone="danger" title="Delete" label={`Delete ${m.title}`} onPress={() => void remove(m)} />
                  <Button small tone="ghost" title="Cancel" onPress={() => setDeleting(null)} />
                </View>
              </View>
            )}
            <View style={s.row}>
              {job ? (
                <Button small title="Stop" label={`Stop downloading ${m.title}`} onPress={() => models.stop(m.id)} />
              ) : state !== "ready" && asking !== m.id ? (
                internet
                  ? <Button small title={state === "partial" ? "Continue download…" : "Download…"} label={`Download ${m.title}`} onPress={() => setAsking(m.id)} />
                  : <Muted small>Switch on Internet in Network above to download.</Muted>
              ) : null}
              {state === "ready" && !providerFor.has(m.id) && <Button small title="Use for chats" label={`Use ${m.title} for chats`} onPress={() => void use(m)} />}
              {state === "ready" && providerFor.has(m.id) && <Muted small>Listed under AI providers.</Muted>}
              {!job && state !== "absent" && deleting !== m.id && (
                <Button small tone="ghost" title="Delete…" label={`Delete ${m.title}…`} onPress={() => setDeleting(m.id)} />
              )}
            </View>
          </View>
        );
      })}
    </Panel>
  );
}

const s = StyleSheet.create({
  model: { borderTopWidth: 1, borderTopColor: color.line, paddingVertical: 10, gap: 6 },
  strong: { ...font.body, color: color.ice, fontWeight: "600" },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  box: { gap: 6, paddingTop: 8, borderTopWidth: 1, borderTopColor: color.line },
  body: { ...font.small, color: color.text },
  progress: { ...font.small, color: color.text, fontFamily: "Menlo" },
});
