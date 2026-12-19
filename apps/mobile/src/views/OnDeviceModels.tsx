/* Settings → On-device models: open models that run on this iPhone with MLX (M6b), and the image
   model (D23). Each one is downloaded only when the person taps Download and confirms the size; the
   download needs the Internet switch and goes through the network gateway (recorded in the audit
   log). Files are checked against the sizes and hashes the app ships with before the model can be used. */
import type { MlxCatalogModel } from "@fortress/providers";
import { NETWORK_SETTINGS } from "@fortress/core";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { errorText, useApp } from "../context.ts";
import { type DownloadableModel, type DownloadJob, downloadBytes, type ModelFiles, type ModelState } from "../mlx-models.ts";
import { Button, Muted, Notice, Panel, SectionLabel, Tag } from "../ui/kit.tsx";
import { color, font } from "../ui/theme.ts";

export const megabytes = (n: number) => `${Math.round(n / (1024 * 1024)).toLocaleString()} MB`;

const WHY_NOT: Record<string, string> = {
  simulator: "MLX models cannot run in the iOS Simulator; they run on the iPhone itself. You can still download them here.",
  "no-metal": "This iPhone's GPU cannot run MLX models.",
  "ios-too-old": "MLX models need iOS 17 or later.",
  "not-in-build": "This build of the app does not include MLX.",
};

type Status = { availability: "available" | "unavailable"; reason?: string; memoryBytes?: number };

const IMAGE_WHY_NOT: Record<string, string> = {
  simulator: "Images cannot be made in the iOS Simulator; they are made on the iPhone itself. You can still download the model here.",
  "not-in-build": "This build of the app does not include image generation.",
};

export function OnDeviceModels() {
  const { runtime, version, changed } = useApp();
  const [providerFor, setProviderFor] = useState<Set<string>>(new Set());
  useEffect(() => {
    void runtime.store.listProviderConfigs().then((configs) => setProviderFor(new Set(configs.filter((c) => c.kind === "mlx").map((c) => String(c.options.model ?? "")))));
  }, [runtime, version]);
  if (!runtime.mlxModels && !runtime.imageModels) return null;

  const use = async (m: MlxCatalogModel) => {
    const c = await runtime.saveProvider({ kind: "mlx", display_name: `${m.title} · MLX`, endpoint: "", enabled: true, options: { model: m.id } });
    const settings = await runtime.settings();
    if (!settings.default_provider_id) await runtime.store.setSetting("default_provider_id", c.id);
    changed();
  };

  return (
    <Panel label="On-device models">
      {runtime.mlxModels && (
        <ModelSection
          title="On-device models" models={runtime.mlxModels} status={() => runtime.mlx?.status() ?? Promise.resolve(null)} whyNot={WHY_NOT} engine="MLX"
          intro={"Open models that run on this iPhone with MLX: once downloaded, they answer with no network at all. Downloading needs Internet switched on, and only happens when you tap Download. Files come from Hugging Face and are checked against the sizes and hashes built into the app. They are left out of iPhone backups, and can be deleted here."}
          action={(m) => providerFor.has(m.id)
            ? <Muted small>Listed under AI providers.</Muted>
            : <Button small title="Use for chats" label={`Use ${m.title} for chats`} onPress={() => void use(m)} />}
        />
      )}
      {runtime.imageModels && (
        <ModelSection
          title="Image model" models={runtime.imageModels} status={() => runtime.images?.status() ?? Promise.resolve(null)} whyNot={IMAGE_WHY_NOT} engine="Image generation"
          intro={"Makes pictures from a description on this iPhone, with no network, once downloaded. Same rules as above: you choose when to download, the files are checked, kept out of backups, and can be deleted here. Once it is on this iPhone, the Images tab appears."}
          action={() => <Muted small>Ready: open the Images tab.</Muted>}
        />
      )}
    </Panel>
  );
}

function ModelSection<M extends DownloadableModel>({ title, intro, models, status: readStatus, whyNot, engine, action }: {
  title: string; intro: string; models: ModelFiles<M>; status: () => Promise<Status | null>; whyNot: Record<string, string>; engine: string;
  action: (m: M) => ReactNode;
}) {
  const { runtime, version, changed } = useApp();
  const [states, setStates] = useState<ModelState<M>[] | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [internet, setInternet] = useState(false);
  const [jobs, setJobs] = useState<Record<string, DownloadJob>>({});
  const [asking, setAsking] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [message, setMessage] = useState<{ id: string; text: string; tone: "amber" | "danger" } | null>(null);

  const load = useCallback(async () => {
    const [list, st, settings] = await Promise.all([models.list(), readStatus(), runtime.settings()]);
    setStates(list);
    setStatus(st);
    setInternet(settings[NETWORK_SETTINGS.internet] === true);
  }, [models, runtime, readStatus]);

  useEffect(() => {
    void load().catch((e) => setMessage({ id: "", text: errorText(e), tone: "danger" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [models, runtime, version]);

  useEffect(() => {
    const read = () => setJobs(models.jobs());
    read();
    return models.watch(read);
  }, [models]);

  const download = async (m: M) => {
    setAsking(null);
    setMessage(null);
    const r = await models.start(m.id);
    if (r.ok) setMessage({ id: m.id, text: `${m.title} is downloaded and checked.`, tone: "amber" });
    else if (r.code === "policy-blocked") setMessage({ id: m.id, text: "Blocked: switch on Internet in Network above, then try again.", tone: "amber" });
    else if (r.code !== "cancelled" && r.code !== "busy") setMessage({ id: m.id, text: r.message, tone: "danger" });
    await load();
    changed();
  };
  const remove = async (m: M) => {
    setDeleting(null);
    await models.remove(m.id);
    await load();
    changed();
  };

  return (
    <>
      <SectionLabel>{title}</SectionLabel>
      <Muted small>{intro}</Muted>
      {status && status.availability !== "available" && <Notice>{whyNot[status.reason ?? ""] ?? `${engine} is not available (${status.reason ?? "no reason given"}).`}</Notice>}
      {states?.map(({ model: m, state, bytesOnDisk, extra }) => {
        const job = jobs[m.id];
        const total = downloadBytes(m);
        const needed = total - Math.min(bytesOnDisk, total);
        const extraSize = (m.extra?.files ?? []).reduce((n, f) => n + f.bytes, 0);
        const extraMissing = state === "ready" && m.extra && extra !== "ready";
        const tight = m.runMemoryBytes && status?.memoryBytes && status.memoryBytes < m.runMemoryBytes;
        return (
          <View key={m.id} style={s.model} accessibilityLabel={m.title}>
            <Text style={s.strong}>{m.title}</Text>
            <View style={s.tags}>
              <Tag>{megabytes(total)}</Tag>
              <Tag>{m.license}</Tag>
              {job ? <Tag tone="cyan">Downloading</Tag> : state === "ready" ? <Tag tone="ok">On this iPhone</Tag> : state === "partial" ? <Tag tone="amber">Partly downloaded</Tag> : null}
            </View>
            <Muted small>{m.note}</Muted>
            {m.extra && state === "ready" && (
              <Muted small>{extra === "ready" ? `${m.extra.title}: on this iPhone.` : `${m.extra.title} (${megabytes(extraSize)}): not downloaded yet. It is needed to start a picture from a photo.`}</Muted>
            )}
            {tight ? (
              <Notice tone="amber">
                {`May not fit: it needs about ${megabytes(m.runMemoryBytes!)} of memory, and iOS reports ${megabytes(status!.memoryBytes!)} free for the app right now. If it does not fit, iOS closes the app while the model loads; nothing is lost. Closing other apps, or reopening this one so no other model is loaded, frees memory.`}
              </Notice>
            ) : null}
            {job && (
              <Text style={s.progress} accessibilityLabel={`${m.title} download progress`}>
                {megabytes(job.done)} of {megabytes(job.total || total)}
              </Text>
            )}
            {message?.id === m.id && <Notice tone={message.tone}>{message.text}</Notice>}
            {asking === m.id && (
              <View style={s.box}>
                <Text style={s.body}>
                  Download {megabytes(needed)} from huggingface.co ({m.repo}) over the internet?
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
              ) : (state !== "ready" || extraMissing) && asking !== m.id ? (
                internet
                  ? (
                    <Button small
                      title={extraMissing ? `Download ${m.extra!.title.toLowerCase()}…` : state === "partial" ? "Continue download…" : "Download…"}
                      label={extraMissing ? `Download ${m.extra!.title.toLowerCase()} of ${m.title}` : `Download ${m.title}`}
                      onPress={() => setAsking(m.id)} />
                  )
                  : <Muted small>Switch on Internet in Network above to download.</Muted>
              ) : null}
              {state === "ready" && action(m)}
              {!job && state !== "absent" && deleting !== m.id && (
                <Button small tone="ghost" title="Delete…" label={`Delete ${m.title}…`} onPress={() => setDeleting(m.id)} />
              )}
            </View>
          </View>
        );
      })}
    </>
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
