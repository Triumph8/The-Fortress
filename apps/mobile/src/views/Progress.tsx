/* Progress (D10, contracts/progression-spec.md): the status window on iPhone. Same rules and wording
   as the web app. The tab appears only while progress tracking is on (Settings); what the System
   proposes waits here for review; XP comes only from the fixed rules; there are no penalties. */
import {
  type Cadence, entrySummary, MAX_PROGRESS_XP, PROGRESSION_SETTING, type ProgressData, type ProgressEntry, type ProgressKind,
  type ProgressView as View_, questXp,
} from "@fortress/core";
import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { errorText, formatWhen, useApp } from "../context.ts";
import { Button, Choice, Confirm, Field, Muted, Notice, Panel, SectionLabel, SwitchRow, Tag, styles as kit } from "../ui/kit.tsx";
import { color, font } from "../ui/theme.ts";

const EMPTY: ProgressData = { tracks: [], skills: [], quests: [], entries: [] };
type Editing = { id: string; kind: ProgressKind; fields: Record<string, string> };
const CADENCES: { value: Cadence; label: string }[] = [{ value: "once", label: "Once" }, { value: "daily", label: "Daily" }, { value: "weekly", label: "Weekly" }];

export function Meter({ into, span, label }: { into: number; span: number; label: string }) {
  const pct = span > 0 ? Math.min(100, Math.round((into / span) * 100)) : 100;
  return (
    <View style={s.meter} accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: span, now: into }}>
      <View style={[s.fill, { width: `${pct}%` }]} />
    </View>
  );
}

function Badge({ level, small }: { level: number | string; small?: boolean }) {
  return (
    <View style={[s.badge, small && s.badgeSmall]} accessibilityLabel={`Level ${level}`}>
      <Text style={[s.badgeText, small && { fontSize: 13 }]}>{level}</Text>
    </View>
  );
}

export function ProgressScreen() {
  const { runtime, version, changed } = useApp();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [data, setData] = useState<ProgressData>(EMPTY);
  const [view, setView] = useState<View_ | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const load = useCallback(async () => {
    const st = await runtime.settings();
    setEnabled(st[PROGRESSION_SETTING] === true);
    setData(await runtime.progression.data());
    setView(await runtime.progression.view());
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
      setMessage(errorText(err));
      return false;
    }
  };
  const setOn = (on: boolean) => act(() => runtime.store.setSetting(PROGRESSION_SETTING, on), on ? "Progress is on." : "Progress is off. Your records are kept.");

  if (enabled === null || !view) return <Muted>Loading…</Muted>;

  if (!enabled) {
    return (
      <ScrollView style={kit.fill} contentContainerStyle={s.pad}>
        <Panel label="Progress">
          <SectionLabel>Progress</SectionLabel>
          <Muted small>
            Track progress in anything you choose, such as fitness, money habits, learning, social skills or cooking, with levels, XP and
            quests. In a System session the Fortress acts as your guide: it helps you assess your skills and set goals, and proposes quests and
            progress for you to confirm. Nothing counts until you confirm it, and missing a quest costs nothing. It stays off until you switch it on.
          </Muted>
          <SwitchRow title="Use progress tracking" hint="Adds this screen and System sessions in Command. Everything stays on this iPhone." value={false} onChange={() => void setOn(true)} />
          {message ? <Notice>{message}</Notice> : null}
        </Panel>
      </ScrollView>
    );
  }

  const tracks = data.tracks.filter((t) => t.review_status === "confirmed" && (showArchived || t.status === "active"));
  const trackView = new Map(view.tracks.map((t) => [t.track.id, t]));
  const rejected = [...data.tracks, ...data.skills, ...data.quests, ...data.entries].filter((r) => r.review_status === "rejected").length;

  const startEdit = (kind: ProgressKind, row: Record<string, unknown>) => {
    const pick = (...keys: string[]) => Object.fromEntries(keys.map((k) => [k, row[k] === null || row[k] === undefined ? "" : String(row[k])]));
    const e = row as unknown as ProgressEntry;
    const fields = kind === "quest" ? pick("title", "criteria", "difficulty", "cadence", "due_on")
      : kind === "entry" ? (e.kind === "assessment" ? pick("note", "level") : e.kind === "progress" ? pick("note", "xp") : pick("note"))
      : pick("name", "description");
    setEditing({ id: String(row.id), kind, fields });
  };
  const saveEdit = () => {
    if (!editing) return;
    const f = editing.fields;
    const changes: Record<string, unknown> = { ...f };
    if ("difficulty" in f) changes.difficulty = Number(f.difficulty);
    if ("level" in f) changes.level = Number(f.level);
    if ("xp" in f) changes.xp = Number(f.xp);
    if ("due_on" in f) changes.due_on = f.due_on || null;
    void act(() => runtime.progression.edit(editing.id, changes), "Saved.").then((ok) => ok && setEditing(null));
  };
  const editForm = (id: string) => (editing?.id === id ? <EditForm editing={editing} setEditing={setEditing} onSave={saveEdit} /> : null);

  return (
    <ScrollView style={kit.fill} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      {message ? <Notice>{message}</Notice> : null}

      <Panel label="Status">
        <SectionLabel>Status</SectionLabel>
        <View style={s.statusHead}>
          <Badge level={view.overall.level} />
          <View style={kit.flex}>
            <Text style={kit.strong}>{`Overall level ${view.overall.level}`}</Text>
            <Muted small>{`${view.overall.xp} XP · ${view.overall.span - view.overall.into} XP to the next level`}</Muted>
            <Meter into={view.overall.into} span={view.overall.span} label="Overall progress to the next level" />
          </View>
        </View>
        {view.tracks.length === 0 && <Muted small>No tracks yet. Add one below, or start a System session in Command and tell it what you want to work on.</Muted>}
      </Panel>

      {view.pending.length > 0 && (
        <Panel label="Waiting for your review">
          <SectionLabel>{`Waiting for your review (${view.pending.length})`}</SectionLabel>
          <Muted small>Proposed by the System. Nothing here counts until you confirm it.</Muted>
          {view.pending.map((p) => (
            <View key={p.row.id} style={s.item} accessibilityLabel={`Proposal: ${p.summary}`}>
              {editForm(p.row.id) ?? <Text style={s.content}>{p.summary}</Text>}
              <View style={kit.row}>
                <Button small tone="primary" title="Confirm" label={`Confirm ${p.summary}`} onPress={() => void act(() => runtime.progression.confirm(p.row.id))} />
                <Button small tone="ghost" title="Edit" label={`Edit ${p.summary}`} onPress={() => startEdit(p.kind, p.row as unknown as Record<string, unknown>)} />
                <Button small tone="ghost" title="Reject" label={`Reject ${p.summary}`} onPress={() => void act(() => runtime.progression.reject(p.row.id))} />
              </View>
            </View>
          ))}
        </Panel>
      )}

      <Panel label="Quests">
        <SectionLabel>Quests</SectionLabel>
        {view.quests.length === 0 ? <Muted>No active quests.</Muted> : view.quests.map((q) => (
          <View key={q.quest.id} style={s.item} accessibilityLabel={`Quest: ${q.quest.title}`}>
            {editForm(q.quest.id) ?? (
              <>
                <Text style={kit.strong}>{q.quest.title}</Text>
                <Muted small>{q.quest.criteria}</Muted>
              </>
            )}
            <View style={kit.row}>
              <Tag tone="cyan">{`${q.xp} XP`}</Tag>
              {q.missed && <Tag tone="amber">missed, still open</Tag>}
              {q.doneThisPeriod && <Tag tone="ok">{`done ${q.quest.cadence === "daily" ? "today" : "this week"}`}</Tag>}
              <Muted small>
                {[q.trackName + (q.skillName ? ` · ${q.skillName}` : ""), q.quest.cadence === "once" ? (q.quest.due_on ? `due ${q.quest.due_on}` : "once") : q.quest.cadence,
                  q.streak > 0 ? `streak ${q.streak}` : ""].filter(Boolean).join(" · ")}
              </Muted>
            </View>
            <View style={kit.row}>
              {!q.doneThisPeriod && <Button small tone="primary" title="Done" label={`Done: ${q.quest.title}`} onPress={() => void act(() => runtime.progression.complete(q.quest.id), `Done: +${q.xp} XP.`)} />}
              <Button small tone="ghost" title="Edit" label={`Edit ${q.quest.title}`} onPress={() => startEdit("quest", q.quest as unknown as Record<string, unknown>)} />
              <Button small tone="ghost" title="Archive" label={`Archive ${q.quest.title}`} onPress={() => void act(() => runtime.progression.archive(q.quest.id))} />
              <Confirm title="Delete…" label={`Delete ${q.quest.title}`} confirm="Delete permanently"
                warning={`Delete the quest “${q.quest.title}”? Its completions are kept as progress.`}
                onConfirm={() => act(() => runtime.progression.remove(q.quest.id), "Deleted.")} />
            </View>
          </View>
        ))}
      </Panel>

      <Panel label="Tracks and skills">
        <SectionLabel>Tracks and skills</SectionLabel>
        <SwitchRow title="Show archived" hint="Archived tracks and skills keep their records." value={showArchived} onChange={setShowArchived} />
        {tracks.length === 0 ? <Muted>None.</Muted> : tracks.map((t) => {
          const tv = trackView.get(t.id);
          const skills = data.skills.filter((x) => x.track_id === t.id && x.review_status === "confirmed" && (showArchived || x.status === "active"));
          const levels = new Map(tv?.skills.map((x) => [x.skill.id, x.level]) ?? []);
          return (
            <View key={t.id} style={[s.track, t.status === "archived" && s.archived]} accessibilityLabel={`Track: ${t.name}`}>
              {editForm(t.id) ?? (
                <View style={s.trackHead}>
                  <Badge small level={tv?.level.level ?? "–"} />
                  <View style={kit.flex}>
                    <Text style={kit.strong}>{t.name}</Text>
                    {t.description ? <Muted small>{t.description}</Muted> : null}
                  </View>
                  {t.status === "archived" && <Tag tone="amber">archived</Tag>}
                </View>
              )}
              {tv && <Meter into={tv.level.into} span={tv.level.span} label={`${t.name}: progress to level ${tv.level.level + 1}`} />}
              <View style={kit.row}>
                <Button small tone="ghost" title="Edit" label={`Edit ${t.name}`} onPress={() => startEdit("track", t as unknown as Record<string, unknown>)} />
                <Button small tone="ghost" title={t.status === "active" ? "Archive" : "Restore"} label={`${t.status === "active" ? "Archive" : "Restore"} ${t.name}`}
                  onPress={() => void act(() => runtime.progression.archive(t.id, t.status === "active"))} />
                <Confirm title="Delete…" label={`Delete ${t.name}`} confirm="Delete permanently"
                  warning={`Delete the track “${t.name}” with its skills, quests and progress? This cannot be undone.`}
                  onConfirm={() => act(() => runtime.progression.remove(t.id), "Deleted.")} />
              </View>
              {skills.map((sk) => {
                const lv = levels.get(sk.id);
                return (
                  <View key={sk.id} style={[s.skill, sk.status === "archived" && s.archived]} accessibilityLabel={`Skill: ${sk.name}`}>
                    {editForm(sk.id) ?? <Text style={s.content}>{`${sk.name} · level ${lv?.level ?? "–"}${lv ? ` · ${lv.into}/${lv.span} XP` : ""}`}</Text>}
                    {lv && <Meter into={lv.into} span={lv.span} label={`${sk.name}: progress to level ${lv.level + 1}`} />}
                    <View style={kit.row}>
                      <SetLevel name={sk.name} onSet={(level) => act(() => runtime.progression.assess(sk.id, level), `${sk.name} set to level ${level}.`)} />
                      <Button small tone="ghost" title="Edit" label={`Edit ${sk.name}`} onPress={() => startEdit("skill", sk as unknown as Record<string, unknown>)} />
                      <Button small tone="ghost" title={sk.status === "active" ? "Archive" : "Restore"} label={`${sk.status === "active" ? "Archive" : "Restore"} ${sk.name}`}
                        onPress={() => void act(() => runtime.progression.archive(sk.id, sk.status === "active"))} />
                      <Confirm title="Delete…" label={`Delete ${sk.name}`} confirm="Delete permanently"
                        warning={`Delete the skill “${sk.name}” and its progress (its XP goes with it)? This cannot be undone.`}
                        onConfirm={() => act(() => runtime.progression.remove(sk.id), "Deleted.")} />
                    </View>
                  </View>
                );
              })}
            </View>
          );
        })}
      </Panel>

      <AddForms data={data} act={act} />

      <Panel label="Recent progress">
        <SectionLabel>Recent progress</SectionLabel>
        {view.recent.length === 0 ? <Muted>Nothing yet.</Muted> : view.recent.map((e) => (
          <View key={e.id} style={s.item}>
            <Text style={s.content}>{entrySummary(e, data)}</Text>
            <View style={kit.row}>
              <Muted small>{formatWhen(e.created_at)}</Muted>
              {e.origin === "proposed" && <Tag>proposed by the System</Tag>}
              <Confirm title="Delete…" label="Delete this progress entry" confirm="Delete permanently" warning="Delete this progress entry and its XP?"
                onConfirm={() => act(() => runtime.progression.remove(e.id), "Deleted.")} />
            </View>
          </View>
        ))}
      </Panel>

      <Panel label="Progress tracking">
        <SectionLabel>Progress tracking</SectionLabel>
        <SwitchRow title="Use progress tracking" hint="Switching off hides this tab and ends System sessions; your records are kept and included in exports."
          value onChange={() => void setOn(false)} />
        {rejected > 0 && <Button small tone="ghost" title={`Clear ${rejected} rejected proposal${rejected === 1 ? "" : "s"}`} onPress={() => void act(() => runtime.progression.clearRejected(), "Cleared.")} />}
      </Panel>
    </ScrollView>
  );
}

const FIELD_LABEL: Record<string, string> = {
  name: "Name", description: "Description", title: "Quest title", criteria: "Done when", difficulty: "Difficulty (1–5)", due_on: "Due (YYYY-MM-DD)",
  note: "Note", level: "Level", xp: `XP (0–${MAX_PROGRESS_XP})`,
};

function EditForm({ editing, setEditing, onSave }: { editing: Editing; setEditing: (e: Editing | null) => void; onSave: () => void }) {
  const set = (k: string, v: string) => setEditing({ ...editing, fields: { ...editing.fields, [k]: v } });
  return (
    <View style={s.edit}>
      {Object.entries(editing.fields).map(([k, v]) => k === "cadence"
        ? <Choice key={k} label="Repeats" value={v as Cadence} options={CADENCES} onChange={(c) => set(k, c)} />
        : <Field key={k} label={FIELD_LABEL[k] ?? k} value={v} onChangeText={(t) => set(k, t)} keyboardType={["difficulty", "level", "xp"].includes(k) ? "number-pad" : "default"} />)}
      <View style={kit.row}>
        <Button small tone="primary" title="Save" onPress={onSave} />
        <Button small tone="ghost" title="Cancel" onPress={() => setEditing(null)} />
      </View>
    </View>
  );
}

function SetLevel({ name, onSet }: { name: string; onSet: (level: number) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState("1");
  if (!open) return <Button small tone="ghost" title="Set level" label={`Set level of ${name}`} onPress={() => setOpen(true)} />;
  return (
    <View style={[kit.row, { alignItems: "flex-end" }]}>
      <Field label="Level" value={level} onChangeText={setLevel} keyboardType="number-pad" />
      <Button small tone="primary" title="Set" onPress={() => void onSet(Number(level)).then((ok) => ok && setOpen(false))} />
      <Button small tone="ghost" title="Cancel" onPress={() => setOpen(false)} />
    </View>
  );
}

function AddForms({ data, act }: { data: ProgressData; act: (fn: () => Promise<unknown>, done?: string) => Promise<boolean> }) {
  const { runtime } = useApp();
  const tracks = data.tracks.filter((t) => t.review_status === "confirmed" && t.status === "active");
  const [what, setWhat] = useState<"track" | "skill" | "quest" | "log">("track");
  const [track, setTrack] = useState({ name: "", description: "" });
  const [trackId, setTrackId] = useState("");
  const [skillId, setSkillId] = useState("");
  const [skill, setSkill] = useState({ name: "", level: "" });
  const [quest, setQuest] = useState({ title: "", criteria: "", difficulty: "2", cadence: "daily" as Cadence, due_on: "" });
  const [log, setLog] = useState({ note: "", xp: "5" });
  const tid = trackId || tracks[0]?.id || "";
  const skills = data.skills.filter((x) => x.track_id === tid && x.review_status === "confirmed" && x.status === "active");
  const pickers = (withSkill: boolean) => (
    <>
      <Choice label="Track" value={tid} options={tracks.map((t) => ({ value: t.id, label: t.name }))} onChange={(v) => { setTrackId(v); setSkillId(""); }} />
      {withSkill && skills.length > 0 && <Choice label="Skill" value={skillId} options={[{ value: "", label: "none" }, ...skills.map((x) => ({ value: x.id, label: x.name }))]} onChange={setSkillId} />}
    </>
  );

  return (
    <Panel label="Add">
      <SectionLabel>Add</SectionLabel>
      <Choice label="What" value={what} onChange={setWhat} options={[
        { value: "track", label: "Track" }, ...(tracks.length ? [{ value: "skill" as const, label: "Skill" }, { value: "quest" as const, label: "Quest" }, { value: "log" as const, label: "Progress" }] : []),
      ]} />
      {what === "track" && (
        <>
          <Field label="Name" placeholder="Fitness" value={track.name} maxLength={200} onChangeText={(name) => setTrack({ ...track, name })} />
          <Field label="Description" placeholder="optional" value={track.description} maxLength={2000} onChangeText={(description) => setTrack({ ...track, description })} />
          <Button tone="primary" title="Add track" disabled={!track.name.trim()}
            onPress={() => void act(() => runtime.progression.addTrack(track.name, track.description), "Track added.").then((ok) => ok && setTrack({ name: "", description: "" }))} />
        </>
      )}
      {what === "skill" && tracks.length > 0 && (
        <>
          {pickers(false)}
          <Field label="Name" placeholder="Running" value={skill.name} maxLength={200} onChangeText={(name) => setSkill({ ...skill, name })} />
          <Field label="Your level now" hint="Optional. 1 = beginner." value={skill.level} keyboardType="number-pad" onChangeText={(level) => setSkill({ ...skill, level })} />
          <Button tone="primary" title="Add skill" disabled={!skill.name.trim()}
            onPress={() => void act(() => runtime.progression.addSkill(tid, skill.name, "", skill.level ? Number(skill.level) : undefined), "Skill added.").then((ok) => ok && setSkill({ name: "", level: "" }))} />
        </>
      )}
      {what === "quest" && tracks.length > 0 && (
        <>
          {pickers(true)}
          <Field label="Quest title" placeholder="Run 3 km" value={quest.title} maxLength={500} onChangeText={(title) => setQuest({ ...quest, title })} />
          <Field label="Done when" placeholder="3 km without stopping" value={quest.criteria} maxLength={2000} onChangeText={(criteria) => setQuest({ ...quest, criteria })} />
          <Choice label="Difficulty" value={quest.difficulty} onChange={(difficulty) => setQuest({ ...quest, difficulty })}
            options={["1", "2", "3", "4", "5"].map((d) => ({ value: d, label: `${d} · ${questXp(Number(d))} XP` }))} />
          <Choice label="Repeats" value={quest.cadence} options={CADENCES} onChange={(cadence) => setQuest({ ...quest, cadence })} />
          {quest.cadence === "once" && <Field label="Due" hint="Optional, YYYY-MM-DD." value={quest.due_on} onChangeText={(due_on) => setQuest({ ...quest, due_on })} />}
          <Button tone="primary" title="Add quest" disabled={!quest.title.trim() || !quest.criteria.trim()}
            onPress={() => void act(() => runtime.progression.addQuest(tid, skillId || null, {
              title: quest.title, criteria: quest.criteria, difficulty: Number(quest.difficulty), cadence: quest.cadence, due_on: quest.due_on || null,
            }), "Quest added.").then((ok) => ok && setQuest({ ...quest, title: "", criteria: "", due_on: "" }))} />
        </>
      )}
      {what === "log" && tracks.length > 0 && (
        <>
          {pickers(true)}
          <Field label="What you did" value={log.note} maxLength={4000} onChangeText={(note) => setLog({ ...log, note })} />
          <Field label={`XP (0–${MAX_PROGRESS_XP})`} value={log.xp} keyboardType="number-pad" onChangeText={(xp) => setLog({ ...log, xp })} />
          <Button tone="primary" title="Log progress" disabled={!log.note.trim()}
            onPress={() => void act(() => runtime.progression.logProgress(tid, skillId || null, log.note, Number(log.xp)), "Logged.").then((ok) => ok && setLog({ ...log, note: "" }))} />
        </>
      )}
    </Panel>
  );
}

const s = StyleSheet.create({
  pad: { padding: 14, paddingBottom: 40 },
  item: { borderTopWidth: 1, borderTopColor: color.line, paddingVertical: 10, gap: 6 },
  content: { ...font.body, color: color.text },
  statusHead: { flexDirection: "row", gap: 14, alignItems: "center" },
  badge: {
    width: 48, height: 48, alignItems: "center", justifyContent: "center", transform: [{ rotate: "45deg" }], borderRadius: 6,
    backgroundColor: "#b9dcf7", borderWidth: 1, borderColor: color.lineHi, shadowColor: color.cyan, shadowOpacity: 0.5, shadowRadius: 8,
  },
  badgeSmall: { width: 30, height: 30, borderRadius: 4 },
  badgeText: { ...font.label, fontSize: 18, color: color.ice, transform: [{ rotate: "-45deg" }] },
  meter: { height: 8, borderRadius: 4, backgroundColor: color.field, borderWidth: 1, borderColor: color.line, overflow: "hidden", marginVertical: 6 },
  fill: { height: "100%", backgroundColor: color.primaryBottom },
  track: { borderTopWidth: 1, borderTopColor: color.line, paddingVertical: 10, gap: 4 },
  trackHead: { flexDirection: "row", alignItems: "center", gap: 12 },
  skill: { marginLeft: 22, paddingVertical: 6, gap: 4 },
  archived: { opacity: 0.6 },
  edit: { gap: 4, paddingVertical: 4 },
});
