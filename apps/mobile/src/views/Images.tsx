/* Images (D23, contracts/images-spec.md): describe a picture and the image model makes it on this
   iPhone, with no network. Pictures are kept with how they were made; each can be shared through
   the share sheet (Save Image, Files, AirDrop) or deleted. A picture can also start from one of the
   person's photos (with the model's photo part), changed as much as they choose. The tab is listed
   only once the image model is downloaded (Settings → On-device models). */
import { useCallback, useEffect, useRef, useState } from "react";
import { Image, ScrollView, StyleSheet, Text, View } from "react-native";
import { errorText, useApp } from "../context.ts";
import { type Change, type ImageRecord, type ImageStatus, type MakeProgress } from "../images.ts";
import { Button, Choice, Confirm, Field, Muted, Notice, Panel, SectionLabel } from "../ui/kit.tsx";
import { color, font } from "../ui/theme.ts";

const QUALITY = [
  { value: "12", label: "Quick" },
  { value: "20", label: "Standard" },
  { value: "30", label: "Detailed" },
] as const;
type Quality = (typeof QUALITY)[number]["value"];

const CHANGES: { value: Change; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "medium", label: "Medium" },
  { value: "strong", label: "Strong" },
];
const CHANGE_HINT: Record<Change, string> = {
  light: "Keeps the photo's look; changes colours and texture a little.",
  medium: "Keeps the layout and pose; redraws it in the described style. Faces change somewhat.",
  strong: "Follows the description more; the photo guides the layout only. Faces will not look like the person.",
};
const changeName = (s: number | undefined) => (s === undefined ? "" : s <= 0.5 ? "light" : s <= 0.65 ? "medium" : "strong");

const STAGE: Record<MakeProgress["stage"], string> = {
  loading: "Loading the model… The first time, iOS prepares it for the Neural Engine, which can take a few minutes.",
  generating: "Making the picture…",
  saving: "Saving…",
};

const fileName = (r: ImageRecord) => `${r.prompt.replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(0, 40).trim().replace(/ /g, "-") || "image"}.png`;

export function ImagesScreen() {
  const { runtime, version } = useApp();
  const studio = runtime.images;
  const [status, setStatus] = useState<ImageStatus | null>(null);
  const [ready, setReady] = useState<boolean | null>(null);
  const [photoReady, setPhotoReady] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [change, setChange] = useState<Change>("medium");
  const [records, setRecords] = useState<ImageRecord[]>([]);
  const [prompt, setPrompt] = useState("");
  const [avoid, setAvoid] = useState("");
  const [quality, setQuality] = useState<Quality>("20");
  const [progress, setProgress] = useState<MakeProgress | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: "amber" | "danger" } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    if (!studio) return;
    const [st, ok, list, withPhoto] = await Promise.all([studio.status(), studio.ready(), studio.list(), studio.photoReady()]);
    setStatus(st);
    setReady(ok);
    setPhotoReady(withPhoto);
    setRecords(list);
  }, [studio]);

  useEffect(() => {
    void load().catch((e) => setMessage({ text: errorText(e), tone: "danger" }));
  }, [load, version]);

  // The picker's copy of the photo is deleted when the screen closes (images-spec §2).
  const photoRef = useRef<string | null>(null);
  photoRef.current = photo;
  useEffect(() => () => {
    if (photoRef.current) void studio?.photos?.discard(photoRef.current).catch(() => {});
  }, [studio]);

  if (!studio) return null;

  const make = async () => {
    setMessage(null);
    const controller = new AbortController();
    abortRef.current = controller;
    setProgress({ stage: "loading" });
    try {
      const r = await studio.make({ prompt, negativePrompt: avoid, steps: Number(quality), ...(photo ? { photo, change } : {}) }, setProgress, controller.signal);
      if (r.ok) setPrompt("");
      else setMessage({ text: r.message, tone: r.code === "cancelled" ? "amber" : "danger" });
      await load();
    } catch (e) {
      setMessage({ text: errorText(e), tone: "danger" });
    } finally {
      abortRef.current = null;
      setProgress(null);
    }
  };

  const pick = async () => {
    if (!studio.photos) return;
    setMessage(null);
    try {
      const uri = await studio.photos.pick();
      if (!uri) return;
      if (photo) await studio.photos.discard(photo);
      setPhoto(uri);
    } catch (e) {
      setMessage({ text: errorText(e), tone: "danger" });
    }
  };
  const dropPhoto = async () => {
    if (photo) await studio.photos?.discard(photo).catch(() => {});
    setPhoto(null);
  };

  const share = async (r: ImageRecord) => {
    if (!runtime.files) return;
    try {
      await runtime.files.share(await studio.bytes(r), fileName(r), "image/png");
    } catch (e) {
      setMessage({ text: errorText(e), tone: "danger" });
    }
  };

  const busy = progress !== null;
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Panel label="Make a picture">
        <SectionLabel>Make a picture</SectionLabel>
        <Muted small>
          Describe what you want to see. The picture is made on this iPhone by Stable Diffusion, with no network; it takes about half a
          minute or more. Short, concrete descriptions work best (subject, setting, style, light).
        </Muted>
        {status && status.availability !== "available" && (
          <Notice>{status.reason === "simulator" ? "Images cannot be made in the iOS Simulator." : "This build of the app cannot make images."}</Notice>
        )}
        {ready === false && <Notice>Download the image model in Settings → On-device models first.</Notice>}
        {photo ? (
          <View style={s.photoBox}>
            <Image source={{ uri: photo }} style={s.thumb} accessibilityLabel="Starting photo" accessibilityIgnoresInvertColors />
            <View style={s.photoSide}>
              <Text style={s.body}>Starting from this photo. Describe the finished picture, not the change.</Text>
              <View style={s.row}>
                <Button small title="Another photo…" disabled={busy} onPress={() => void pick()} />
                <Button small tone="ghost" title="Remove photo" disabled={busy} onPress={() => void dropPhoto()} />
              </View>
            </View>
          </View>
        ) : ready && studio.photos ? (
          photoReady
            ? <View style={s.row}><Button small title="Start from a photo…" disabled={busy} onPress={() => void pick()} /></View>
            : <Muted small>To start from one of your photos, download the photo part of the model in Settings → On-device models.</Muted>
        ) : null}
        <Field label={photo ? "Describe the finished picture" : "Describe the picture"}
          placeholder={photo ? "a man in a red cape, comic-book cover art, bold ink lines, vivid colours" : "a frozen fortress of ice crystals at dawn, digital painting"}
          value={prompt} onChangeText={setPrompt} multiline maxLength={1000} editable={!busy} />
        <Field label="Leave out (optional)" placeholder="blurry, text, watermark" value={avoid} onChangeText={setAvoid} maxLength={1000} editable={!busy} />
        {photo && (
          <>
            <Choice label="How much to change" value={change} onChange={(v) => !busy && setChange(v)} options={CHANGES} />
            <Muted small>{CHANGE_HINT[change]}</Muted>
          </>
        )}
        <Choice label="Quality" value={quality} onChange={(v) => !busy && setQuality(v)} options={QUALITY.map((q) => ({ value: q.value, label: q.label }))} />
        {progress && (
          <Text style={s.progress} accessibilityLabel="Picture progress">
            {progress.step && progress.of ? `Step ${progress.step} of ${progress.of}` : STAGE[progress.stage]}
          </Text>
        )}
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
        <View style={s.row}>
          {busy
            ? <Button tone="danger" title="Stop" onPress={() => abortRef.current?.abort()} />
            : <Button tone="primary" title="Make picture" disabled={!prompt.trim() || !ready || status?.availability !== "available"} onPress={() => void make()} />}
        </View>
      </Panel>

      <Panel label="Your pictures">
        <SectionLabel>{`Your pictures · ${records.length}`}</SectionLabel>
        {records.length === 0 && <Muted small>None yet. Pictures you make are kept here, on this iPhone, and included in its backups.</Muted>}
        {records.map((r) => (
          <View key={r.id} style={s.item} accessibilityLabel={`Picture: ${r.prompt}`}>
            <Image source={{ uri: studio.uri(r) }} style={s.image} accessibilityIgnoresInvertColors resizeMode="contain" />
            <Text style={s.prompt} selectable>{r.prompt}</Text>
            {r.negative_prompt ? <Muted small>{`Leaving out: ${r.negative_prompt}`}</Muted> : null}
            <Muted small>{`${r.width} × ${r.height} · ${r.from_photo ? `from a photo, ${changeName(r.strength)} change · ` : ""}${r.steps} steps · seed ${r.seed} · ${new Date(r.created_at).toLocaleString()}`}</Muted>
            <View style={s.row}>
              {runtime.files && <Button small title="Share…" label={`Share picture: ${r.prompt}`} onPress={() => void share(r)} />}
              <Confirm title="Delete…" label={`Delete picture: ${r.prompt}`} warning="Delete this picture from this iPhone? This cannot be undone."
                confirm="Delete" onConfirm={async () => { await studio.remove(r.id); await load(); }} />
            </View>
          </View>
        ))}
      </Panel>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  pad: { padding: 12, gap: 12 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  progress: { ...font.small, color: color.text, fontFamily: "Menlo" },
  item: { borderTopWidth: 1, borderTopColor: color.line, paddingVertical: 10, gap: 6 },
  image: { width: "100%", aspectRatio: 1, borderRadius: 8, backgroundColor: color.field },
  prompt: { ...font.body, color: color.ice },
  photoBox: { flexDirection: "row", gap: 10, alignItems: "center" },
  photoSide: { flex: 1, gap: 6 },
  thumb: { width: 88, height: 88, borderRadius: 8, backgroundColor: color.field },
  body: { ...font.small, color: color.text },
});
