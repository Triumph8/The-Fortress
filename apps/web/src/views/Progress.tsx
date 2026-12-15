/* Progress (D10, contracts/progression-spec.md): the status window. Off until the user switches it
   on. The user's own tracks, skills and quests count at once; what the System proposes in a System
   session waits here for review. XP comes only from the fixed rules; there are no penalties. */

import {
  type Cadence, entrySummary, MAX_PROGRESS_XP, PROGRESSION_SETTING, type ProgressData, type ProgressEntry, type ProgressKind,
  type ProgressView as View, questXp,
} from "@fortress/core";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { errorText, formatWhen, useApp } from "../context.ts";

const EMPTY: ProgressData = { tracks: [], skills: [], quests: [], entries: [] };

export function Meter({ into, span, label }: { into: number; span: number; label: string }) {
  const pct = span > 0 ? Math.min(100, Math.round((into / span) * 100)) : 100;
  return (
    <span className="xp-meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={span} aria-valuenow={into}>
      <span className="xp-fill" style={{ width: `${pct}%` }} />
    </span>
  );
}

export function ProgressView() {
  const { runtime, version, changed } = useApp();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [data, setData] = useState<ProgressData>(EMPTY);
  const [view, setView] = useState<View | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; kind: ProgressKind; fields: Record<string, string> } | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; text: string } | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const load = useCallback(async () => {
    const s = await runtime.settings();
    setEnabled(s[PROGRESSION_SETTING] === true);
    const d = await runtime.progression.data();
    setData(d);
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

  if (enabled === null || !view) return <p className="muted">Loading…</p>;

  if (!enabled) {
    return (
      <div className="stack">
        <section className="panel" aria-labelledby="p-about">
          <h2 className="section-label" id="p-about">Progress</h2>
          <p className="muted">
            Track progress in anything you choose, such as fitness, money habits, learning, social skills or cooking, with levels, XP and
            quests. In a System session the Fortress acts as your guide: it helps you assess your skills and set goals, and proposes quests and
            progress for you to confirm. Nothing counts until you confirm it, and missing a quest costs nothing. It stays off until you switch it on.
          </p>
          <label className="switch">
            <input type="checkbox" role="switch" checked={false} onChange={() => void setOn(true)} />
            <span><strong>Use progress tracking</strong><span className="hint">Adds this screen's records and System sessions in Command. Everything stays on this device.</span></span>
          </label>
          {message && <p className="result" role="status">{message}</p>}
        </section>
      </div>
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
  const saveEdit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!editing) return;
    const f = editing.fields;
    const changes: Record<string, unknown> = { ...f };
    if ("difficulty" in f) changes.difficulty = Number(f.difficulty);
    if ("level" in f) changes.level = Number(f.level);
    if ("xp" in f) changes.xp = Number(f.xp);
    if ("due_on" in f) changes.due_on = f.due_on || null;
    void act(() => runtime.progression.edit(editing.id, changes), "Saved.").then((ok) => ok && setEditing(null));
  };

  return (
    <div className="stack">
      {message && <p className="result" role="status">{message}</p>}

      <section className="panel status-window" aria-labelledby="p-status">
        <h2 className="section-label" id="p-status">Status</h2>
        <div className="status-head">
          <span className="level-badge" aria-label={`Overall level ${view.overall.level}`}>{view.overall.level}</span>
          <span>
            <strong>Overall level {view.overall.level}</strong>
            <span className="muted small"> · {view.overall.xp} XP · {view.overall.span - view.overall.into} XP to the next level</span>
            <Meter into={view.overall.into} span={view.overall.span} label="Overall progress to the next level" />
          </span>
        </div>
        {view.tracks.length === 0 && <p className="muted">No tracks yet. Add one below, or start a System session in Command and tell it what you want to work on.</p>}
      </section>

      {view.pending.length > 0 && (
        <section className="panel" aria-labelledby="p-review">
          <h2 className="section-label" id="p-review">Waiting for your review ({view.pending.length})</h2>
          <p className="muted small">Proposed by the System. Nothing here counts until you confirm it. Confirming an item also confirms the track or skill it belongs to; rejecting a track or skill rejects what was proposed in it.</p>
          <ul className="mem-list">
            {view.pending.map((p) => (
              <li key={p.row.id} className="mem">
                {editing?.id === p.row.id ? <EditForm editing={editing} setEditing={setEditing} onSubmit={saveEdit} /> : <span className="content">{p.summary}</span>}
                <span className="row-actions">
                  <button className="btn small" type="button" onClick={() => void act(() => runtime.progression.confirm(p.row.id))}>Confirm</button>
                  <button className="btn small ghost" type="button" onClick={() => startEdit(p.kind, p.row as unknown as Record<string, unknown>)}>Edit</button>
                  <button className="btn small ghost" type="button" onClick={() => void act(() => runtime.progression.reject(p.row.id))}>Reject</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="panel" aria-labelledby="p-quests">
        <h2 className="section-label" id="p-quests">Quests</h2>
        {view.quests.length === 0 ? <p className="muted">No active quests.</p> : (
          <ul className="mem-list">
            {view.quests.map((q) => (
              <li key={q.quest.id} className="mem">
                {editing?.id === q.quest.id ? <EditForm editing={editing} setEditing={setEditing} onSubmit={saveEdit} /> : (
                  <span className="content"><strong>{q.quest.title}</strong> <span className="muted small">— {q.quest.criteria}</span></span>
                )}
                <span className="meta">
                  <span className="tag cyan">{q.xp} XP</span>
                  <span>{q.trackName}{q.skillName ? ` · ${q.skillName}` : ""}</span>
                  <span>{q.quest.cadence === "once" ? (q.quest.due_on ? `due ${q.quest.due_on}` : "once") : q.quest.cadence}</span>
                  {q.missed && <span className="tag amber">missed, still open</span>}
                  {q.doneThisPeriod && <span className="tag ok">done {q.quest.cadence === "daily" ? "today" : "this week"}</span>}
                  {q.streak > 0 && <span>streak {q.streak}</span>}
                </span>
                <span className="row-actions">
                  {!q.doneThisPeriod && <button className="btn small" type="button" onClick={() => void act(() => runtime.progression.complete(q.quest.id), `Done: +${q.xp} XP.`)}>Done</button>}
                  <button className="btn small ghost" type="button" onClick={() => startEdit("quest", q.quest as unknown as Record<string, unknown>)}>Edit</button>
                  <button className="btn small ghost" type="button" onClick={() => void act(() => runtime.progression.archive(q.quest.id))}>Archive</button>
                  <button className="btn small ghost danger" type="button" onClick={() => setDeleting({ id: q.quest.id, text: `Delete the quest “${q.quest.title}”? Its completions are kept as progress.` })}>Delete</button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel" aria-labelledby="p-tracks">
        <h2 className="section-label" id="p-tracks">Tracks and skills</h2>
        <label className="check"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label>
        {tracks.length === 0 ? <p className="muted">None.</p> : tracks.map((t) => {
          const tv = trackView.get(t.id);
          const skills = data.skills.filter((s) => s.track_id === t.id && s.review_status === "confirmed" && (showArchived || s.status === "active"));
          const skillLevel = new Map(tv?.skills.map((s) => [s.skill.id, s.level]) ?? []);
          return (
            <div key={t.id} className={`track${t.status === "archived" ? " archived" : ""}`}>
              {editing?.id === t.id ? <EditForm editing={editing} setEditing={setEditing} onSubmit={saveEdit} /> : (
                <div className="track-head">
                  <span className="level-badge small">{tv?.level.level ?? "–"}</span>
                  <span className="track-name"><strong>{t.name}</strong>{t.description && <span className="muted small"> — {t.description}</span>}</span>
                  {t.status === "archived" && <span className="tag amber">archived</span>}
                  <span className="row-actions">
                    <button className="btn small ghost" type="button" onClick={() => startEdit("track", t as unknown as Record<string, unknown>)}>Edit</button>
                    <button className="btn small ghost" type="button" onClick={() => void act(() => runtime.progression.archive(t.id, t.status === "active"))}>{t.status === "active" ? "Archive" : "Restore"}</button>
                    <button className="btn small ghost danger" type="button" onClick={() => setDeleting({ id: t.id, text: `Delete the track “${t.name}” with its skills, quests and progress? This cannot be undone.` })}>Delete</button>
                  </span>
                </div>
              )}
              {tv && <Meter into={tv.level.into} span={tv.level.span} label={`${t.name}: progress to level ${tv.level.level + 1}`} />}
              <ul className="skill-list">
                {skills.map((s) => {
                  const lv = skillLevel.get(s.id);
                  return (
                    <li key={s.id} className={s.status === "archived" ? "archived" : ""}>
                      {editing?.id === s.id ? <EditForm editing={editing} setEditing={setEditing} onSubmit={saveEdit} /> : (
                        <>
                          <span className="skill-name">{s.name} <span className="muted small">level {lv?.level ?? "–"}{lv ? ` · ${lv.into}/${lv.span} XP` : ""}</span></span>
                          {lv && <Meter into={lv.into} span={lv.span} label={`${s.name}: progress to level ${lv.level + 1}`} />}
                          <span className="row-actions">
                            <AssessButton onAssess={(level) => act(() => runtime.progression.assess(s.id, level), `${s.name} set to level ${level}.`)} />
                            <button className="btn small ghost" type="button" onClick={() => startEdit("skill", s as unknown as Record<string, unknown>)}>Edit</button>
                            <button className="btn small ghost" type="button" onClick={() => void act(() => runtime.progression.archive(s.id, s.status === "active"))}>{s.status === "active" ? "Archive" : "Restore"}</button>
                            <button className="btn small ghost danger" type="button" onClick={() => setDeleting({ id: s.id, text: `Delete the skill “${s.name}” and its progress (its XP goes with it)? This cannot be undone.` })}>Delete</button>
                          </span>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
        {deleting && (
          <div className="confirm" role="alertdialog" aria-label="Confirm delete">
            <span>{deleting.text}</span>
            <button className="btn small primary danger" type="button" onClick={() => void act(() => runtime.progression.remove(deleting.id), "Deleted.").then(() => setDeleting(null))}>Delete permanently</button>
            <button className="btn small ghost" type="button" onClick={() => setDeleting(null)}>Cancel</button>
          </div>
        )}
      </section>

      <AddForms data={data} act={act} />

      <section className="panel" aria-labelledby="p-log">
        <h2 className="section-label" id="p-log">Recent progress</h2>
        {view.recent.length === 0 ? <p className="muted">Nothing yet.</p> : (
          <ul className="mem-list">
            {view.recent.map((e) => (
              <li key={e.id} className="mem">
                <span className="content">{entrySummary(e, data)}</span>
                <span className="meta"><span>{formatWhen(e.created_at)}</span>{e.origin === "proposed" && <span className="tag">proposed by the System, confirmed by you</span>}</span>
                <span className="row-actions"><button className="btn small ghost danger" type="button" onClick={() => setDeleting({ id: e.id, text: "Delete this progress entry and its XP?" })}>Delete</button></span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel" aria-labelledby="p-switch">
        <h2 className="section-label" id="p-switch">Progress tracking</h2>
        <label className="switch">
          <input type="checkbox" role="switch" checked onChange={() => void setOn(false)} />
          <span><strong>Use progress tracking</strong><span className="hint">Switching off hides this screen and ends System sessions; your records are kept and included in exports.</span></span>
        </label>
        {rejected > 0 && <button className="btn small ghost" type="button" onClick={() => void act(() => runtime.progression.clearRejected(), "Cleared.")}>Clear {rejected} rejected proposal{rejected === 1 ? "" : "s"}</button>}
      </section>
    </div>
  );
}

function EditForm({ editing, setEditing, onSubmit }: {
  editing: { id: string; kind: ProgressKind; fields: Record<string, string> };
  setEditing: (e: { id: string; kind: ProgressKind; fields: Record<string, string> } | null) => void;
  onSubmit: (e: FormEvent) => void;
}) {
  const set = (k: string, v: string) => setEditing({ ...editing, fields: { ...editing.fields, [k]: v } });
  const label: Record<string, string> = { name: "Name", description: "Description", title: "Quest title", criteria: "Done when", difficulty: "Difficulty (1–5)", cadence: "Repeats", due_on: "Due (YYYY-MM-DD)", note: "Note", level: "Level", xp: `XP (0–${MAX_PROGRESS_XP})` };
  return (
    <form className="inline-form" onSubmit={onSubmit}>
      {Object.entries(editing.fields).map(([k, v]) => (
        <label key={k} className="field">{label[k] ?? k}
          {k === "cadence" ? (
            <select value={v} onChange={(e) => set(k, e.target.value)}><option value="once">Once</option><option value="daily">Daily</option><option value="weekly">Weekly</option></select>
          ) : <input value={v} onChange={(e) => set(k, e.target.value)} inputMode={["difficulty", "level", "xp"].includes(k) ? "numeric" : undefined} />}
        </label>
      ))}
      <button className="btn small" type="submit">Save</button>
      <button className="btn small ghost" type="button" onClick={() => setEditing(null)}>Cancel</button>
    </form>
  );
}

function AssessButton({ onAssess }: { onAssess: (level: number) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState("1");
  if (!open) return <button className="btn small ghost" type="button" onClick={() => setOpen(true)}>Set level</button>;
  return (
    <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void onAssess(Number(level)).then((ok) => ok && setOpen(false)); }}>
      <input aria-label="Level" value={level} onChange={(e) => setLevel(e.target.value)} inputMode="numeric" size={4} />
      <button className="btn small" type="submit">Set</button>
      <button className="btn small ghost" type="button" onClick={() => setOpen(false)}>Cancel</button>
    </form>
  );
}

function AddForms({ data, act }: { data: ProgressData; act: (fn: () => Promise<unknown>, done?: string) => Promise<boolean> }) {
  const { runtime } = useApp();
  const tracks = data.tracks.filter((t) => t.review_status === "confirmed" && t.status === "active");
  const [track, setTrack] = useState({ name: "", description: "" });
  const [skill, setSkill] = useState({ track: "", name: "", level: "" });
  const [quest, setQuest] = useState({ track: "", skill: "", title: "", criteria: "", difficulty: "2", cadence: "daily" as Cadence, due_on: "" });
  const [log, setLog] = useState({ track: "", skill: "", note: "", xp: "5" });
  const skillsOf = (trackId: string) => data.skills.filter((s) => s.track_id === trackId && s.review_status === "confirmed" && s.status === "active");
  const pickTrack = (v: string) => v || tracks[0]?.id || "";

  return (
    <section className="panel" aria-labelledby="p-add">
      <h2 className="section-label" id="p-add">Add</h2>
      <h3>Track</h3>
      <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void act(() => runtime.progression.addTrack(track.name, track.description), "Track added.").then((ok) => ok && setTrack({ name: "", description: "" })); }}>
        <label className="field">Name<input value={track.name} maxLength={200} placeholder="Fitness" onChange={(e) => setTrack({ ...track, name: e.target.value })} /></label>
        <label className="field">Description<input value={track.description} maxLength={2000} placeholder="optional" onChange={(e) => setTrack({ ...track, description: e.target.value })} /></label>
        <button className="btn small" type="submit" disabled={!track.name.trim()}>Add track</button>
      </form>
      {tracks.length > 0 && (
        <>
          <h3>Skill</h3>
          <form className="inline-form" onSubmit={(e) => {
            e.preventDefault();
            void act(() => runtime.progression.addSkill(pickTrack(skill.track), skill.name, "", skill.level ? Number(skill.level) : undefined), "Skill added.")
              .then((ok) => ok && setSkill({ ...skill, name: "", level: "" }));
          }}>
            <label className="field">Track<select value={pickTrack(skill.track)} onChange={(e) => setSkill({ ...skill, track: e.target.value })}>{tracks.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
            <label className="field">Name<input value={skill.name} maxLength={200} placeholder="Running" onChange={(e) => setSkill({ ...skill, name: e.target.value })} /></label>
            <label className="field">Your level now<input value={skill.level} placeholder="optional, 1 = beginner" inputMode="numeric" onChange={(e) => setSkill({ ...skill, level: e.target.value })} /></label>
            <button className="btn small" type="submit" disabled={!skill.name.trim()}>Add skill</button>
          </form>

          <h3>Quest</h3>
          <form className="inline-form" onSubmit={(e) => {
            e.preventDefault();
            void act(() => runtime.progression.addQuest(pickTrack(quest.track), quest.skill || null, {
              title: quest.title, criteria: quest.criteria, difficulty: Number(quest.difficulty), cadence: quest.cadence, due_on: quest.due_on || null,
            }), "Quest added.").then((ok) => ok && setQuest({ ...quest, title: "", criteria: "", due_on: "" }));
          }}>
            <label className="field">Track<select value={pickTrack(quest.track)} onChange={(e) => setQuest({ ...quest, track: e.target.value, skill: "" })}>{tracks.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
            <label className="field">Skill<select value={quest.skill} onChange={(e) => setQuest({ ...quest, skill: e.target.value })}><option value="">none</option>{skillsOf(pickTrack(quest.track)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            <label className="field">Quest title<input value={quest.title} maxLength={500} placeholder="Run 3 km" onChange={(e) => setQuest({ ...quest, title: e.target.value })} /></label>
            <label className="field">Done when<input value={quest.criteria} maxLength={2000} placeholder="3 km without stopping" onChange={(e) => setQuest({ ...quest, criteria: e.target.value })} /></label>
            <label className="field">Difficulty<select value={quest.difficulty} onChange={(e) => setQuest({ ...quest, difficulty: e.target.value })}>{[1, 2, 3, 4, 5].map((d) => <option key={d} value={d}>{d} ({questXp(d)} XP)</option>)}</select></label>
            <label className="field">Repeats<select value={quest.cadence} onChange={(e) => setQuest({ ...quest, cadence: e.target.value as Cadence })}><option value="once">Once</option><option value="daily">Daily</option><option value="weekly">Weekly</option></select></label>
            {quest.cadence === "once" && <label className="field">Due<input type="date" value={quest.due_on} onChange={(e) => setQuest({ ...quest, due_on: e.target.value })} /></label>}
            <button className="btn small" type="submit" disabled={!quest.title.trim() || !quest.criteria.trim()}>Add quest</button>
          </form>

          <h3>Progress without a quest</h3>
          <form className="inline-form" onSubmit={(e) => {
            e.preventDefault();
            void act(() => runtime.progression.logProgress(pickTrack(log.track), log.skill || null, log.note, Number(log.xp)), "Logged.").then((ok) => ok && setLog({ ...log, note: "" }));
          }}>
            <label className="field">Track<select value={pickTrack(log.track)} onChange={(e) => setLog({ ...log, track: e.target.value, skill: "" })}>{tracks.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
            <label className="field">Skill<select value={log.skill} onChange={(e) => setLog({ ...log, skill: e.target.value })}><option value="">none</option>{skillsOf(pickTrack(log.track)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            <label className="field">What you did<input value={log.note} maxLength={4000} onChange={(e) => setLog({ ...log, note: e.target.value })} /></label>
            <label className="field">XP (0–{MAX_PROGRESS_XP})<input value={log.xp} inputMode="numeric" onChange={(e) => setLog({ ...log, xp: e.target.value })} /></label>
            <button className="btn small" type="submit" disabled={!log.note.trim()}>Log</button>
          </form>
        </>
      )}
    </section>
  );
}

