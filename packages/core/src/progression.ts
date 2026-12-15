/* Progression (contracts/progression-spec.md, decision D10). The user tracks progress in whatever
   they choose; in a System session the model plays the System, a guide that assesses skills,
   proposes quests and records progress. XP and levels come only from the formulas here, and
   nothing the System proposes counts until the user confirms it. No penalties, no reminders. */

import type { IdGenerator } from "./ids.ts";
import type { Clock, Iso } from "./types.ts";
import { isoFromMs } from "./types.ts";

export type ProgressReview = "pending" | "confirmed" | "rejected";
export type ProgressOrigin = "user_stated" | "proposed";
export type Cadence = "once" | "daily" | "weekly";

interface Base {
  id: string;
  review_status: ProgressReview;
  origin: ProgressOrigin;
  created_at: Iso;
  updated_at: Iso;
}
export interface ProgressTrack extends Base {
  name: string;
  description: string;
  status: "active" | "archived";
}
export interface ProgressSkill extends Base {
  track_id: string;
  name: string;
  description: string;
  status: "active" | "archived";
}
export interface ProgressQuest extends Base {
  track_id: string;
  skill_id: string | null;
  title: string;
  criteria: string;
  difficulty: number;
  cadence: Cadence;
  due_on: string | null;
  status: "active" | "completed" | "archived";
}
export interface ProgressEntry extends Base {
  track_id: string;
  skill_id: string | null;
  quest_id: string | null;
  kind: "assessment" | "completion" | "progress";
  note: string;
  xp: number;
  level: number | null;
  period: string | null;
  conversation_id: string | null;
  message_id: string | null;
  reviewed_at: Iso | null;
}

export interface ProgressData {
  tracks: ProgressTrack[];
  skills: ProgressSkill[];
  quests: ProgressQuest[];
  entries: ProgressEntry[];
}
export type ProgressKind = "track" | "skill" | "quest" | "entry";

export interface ProgressionRepository {
  listProgress(): Promise<ProgressData>;
  putProgress(kind: ProgressKind, row: ProgressTrack | ProgressSkill | ProgressQuest | ProgressEntry): Promise<void>; // insert or replace
  deleteProgress(kind: ProgressKind, id: string): Promise<void>; // cascades as the schema says
}

export const PROGRESSION_SETTING = "progression.enabled";

/* ------------------------------------------------------------------ formulas (§3) */

const QUEST_XP = [10, 25, 50, 100, 200];
export const MAX_PROGRESS_XP = 25;
export const MAX_LEVEL = 100;

export function questXp(difficulty: number): number {
  if (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 5) throw new ProgressionError("invalid-difficulty", "Difficulty is a whole number from 1 to 5.");
  return QUEST_XP[difficulty - 1]!;
}
export const levelXp = (level: number) => 50 * level * (level - 1);
export function levelFor(xp: number): number {
  let level = 1;
  while (level < MAX_LEVEL && levelXp(level + 1) <= xp) level++;
  return level;
}
export function levelProgress(xp: number): { level: number; xp: number; into: number; span: number } {
  const level = levelFor(xp);
  return { level, xp, into: xp - levelXp(level), span: levelXp(level + 1) - levelXp(level) };
}

/* ------------------------------------------------------------------ dates and periods (§4) */

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY = 86_400_000;
function dayMs(date: string): number {
  const m = DATE.exec(date);
  if (!m) throw new ProgressionError("invalid-date", `Not a date (YYYY-MM-DD): ${date}`);
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (new Date(ms).toISOString().slice(0, 10) !== date) throw new ProgressionError("invalid-date", `Not a date: ${date}`);
  return ms;
}
const dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const isDate = (s: string) => { try { dayMs(s); return true; } catch { return false; } };
export const addDays = (date: string, n: number) => dateOf(dayMs(date) + n * DAY);

export function isoWeek(date: string): string {
  const ms = dayMs(date);
  const weekday = (new Date(ms).getUTCDay() + 6) % 7; // Monday 0
  const thursday = ms + (3 - weekday) * DAY;
  const year = new Date(thursday).getUTCFullYear();
  const week = 1 + Math.floor((thursday - Date.UTC(year, 0, 1)) / DAY / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

export function periodKey(cadence: Cadence, date: string): string | null {
  if (cadence === "daily") return dateOf(dayMs(date));
  if (cadence === "weekly") return isoWeek(date);
  return null;
}

const counts = (e: { review_status: ProgressReview }) => e.review_status === "confirmed";

export function streak(quest: Pick<ProgressQuest, "id" | "cadence">, entries: ProgressEntry[], today: string): number {
  if (quest.cadence === "once") return 0;
  const done = new Set(entries.filter((e) => e.quest_id === quest.id && e.kind === "completion" && counts(e)).map((e) => e.period));
  const step = quest.cadence === "daily" ? 1 : 7;
  let cursor = today;
  if (!done.has(periodKey(quest.cadence, cursor))) cursor = addDays(cursor, -step);
  let n = 0;
  while (done.has(periodKey(quest.cadence, cursor))) {
    n++;
    cursor = addDays(cursor, -step);
  }
  return n;
}

/* ------------------------------------------------------------------ XP (§3) */

const byTime = (a: ProgressEntry, b: ProgressEntry) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function skillXp(skillId: string, entries: ProgressEntry[]): number {
  const mine = entries.filter((e) => e.skill_id === skillId && counts(e)).sort(byTime);
  const lastAssessment = mine.filter((e) => e.kind === "assessment").at(-1);
  const after = lastAssessment ? mine.slice(mine.indexOf(lastAssessment) + 1) : mine;
  return (lastAssessment?.xp ?? 0) + after.filter((e) => e.kind !== "assessment").reduce((n, e) => n + e.xp, 0);
}

/* ------------------------------------------------------------------ the status window */

export interface QuestView {
  quest: ProgressQuest;
  trackName: string;
  skillName: string | null;
  xp: number;
  streak: number;
  doneThisPeriod: boolean;
  due: boolean;
  missed: boolean;
}
export interface SkillView { skill: ProgressSkill; level: ReturnType<typeof levelProgress> }
export interface TrackView { track: ProgressTrack; level: ReturnType<typeof levelProgress>; skills: SkillView[] }
export interface ProgressView {
  today: string;
  overall: ReturnType<typeof levelProgress>;
  tracks: TrackView[];
  quests: QuestView[]; // active, confirmed; due first
  pending: { kind: ProgressKind; row: ProgressTrack | ProgressSkill | ProgressQuest | ProgressEntry; summary: string }[];
  recent: ProgressEntry[]; // confirmed, newest first, at most 20
}

const usable = (r: { review_status: ProgressReview }) => r.review_status === "confirmed";

export function progressView(data: ProgressData, today: string): ProgressView {
  const tracks = data.tracks.filter((t) => usable(t) && t.status === "active").sort((a, b) => a.name.localeCompare(b.name));
  const trackViews: TrackView[] = tracks.map((track) => {
    const skills = data.skills.filter((s) => s.track_id === track.id && usable(s) && s.status === "active").sort((a, b) => a.name.localeCompare(b.name));
    const skillViews = skills.map((skill) => ({ skill, level: levelProgress(skillXp(skill.id, data.entries)) }));
    const loose = data.entries.filter((e) => e.track_id === track.id && e.skill_id === null && counts(e)).reduce((n, e) => n + e.xp, 0);
    return { track, skills: skillViews, level: levelProgress(skillViews.reduce((n, s) => n + s.level.xp, 0) + loose) };
  });
  const trackName = new Map(data.tracks.map((t) => [t.id, t.name]));
  const skillName = new Map(data.skills.map((s) => [s.id, s.name]));
  const activeTracks = new Set(tracks.map((t) => t.id));
  const quests: QuestView[] = data.quests
    .filter((q) => usable(q) && q.status === "active" && activeTracks.has(q.track_id))
    .map((quest) => {
      const period = periodKey(quest.cadence, today);
      const doneThisPeriod = data.entries.some((e) => e.quest_id === quest.id && e.kind === "completion" && counts(e) && e.period === period);
      const missed = quest.cadence === "once" && quest.due_on !== null && quest.due_on < today;
      const due = quest.cadence === "once" ? quest.due_on !== null && quest.due_on <= today : !doneThisPeriod;
      return {
        quest, trackName: trackName.get(quest.track_id) ?? "", skillName: quest.skill_id ? skillName.get(quest.skill_id) ?? null : null,
        xp: questXp(quest.difficulty), streak: streak(quest, data.entries, today), doneThisPeriod, due, missed,
      };
    })
    .sort((a, b) => Number(b.due) - Number(a.due) || a.quest.title.localeCompare(b.quest.title));
  const pending: ProgressView["pending"] = [
    ...data.tracks.filter((t) => t.review_status === "pending").map((row) => ({ kind: "track" as const, row, summary: `New track: ${row.name}` })),
    ...data.skills.filter((s) => s.review_status === "pending").map((row) => ({ kind: "skill" as const, row, summary: `New skill in ${trackName.get(row.track_id) ?? "?"}: ${row.name}` })),
    ...data.quests.filter((q) => q.review_status === "pending").map((row) => ({
      kind: "quest" as const, row, summary: `Quest: ${row.title} (${row.cadence}, difficulty ${row.difficulty}, ${questXp(row.difficulty)} XP)`,
    })),
    ...data.entries.filter((e) => e.review_status === "pending").map((row) => ({ kind: "entry" as const, row, summary: entrySummary(row, data) })),
  ];
  const recent = data.entries.filter(counts).sort(byTime).reverse().slice(0, 20);
  return { today, overall: levelProgress(trackViews.reduce((n, t) => n + t.level.xp, 0)), tracks: trackViews, quests, pending, recent };
}

export function entrySummary(e: ProgressEntry, data: ProgressData): string {
  const where = e.skill_id ? data.skills.find((s) => s.id === e.skill_id)?.name : data.tracks.find((t) => t.id === e.track_id)?.name;
  if (e.kind === "assessment") return `Assessment: ${where ?? "?"} at level ${e.level} (${e.xp} XP)${e.note ? `: ${e.note}` : ""}`;
  if (e.kind === "completion") return `Done: ${data.quests.find((q) => q.id === e.quest_id)?.title ?? "a quest"} (+${e.xp} XP)${e.note ? `: ${e.note}` : ""}`;
  return `Progress in ${where ?? "?"} (+${e.xp} XP)${e.note ? `: ${e.note}` : ""}`;
}

/* ------------------------------------------------------------------ the System block (§7) */

export const SYSTEM_SESSION_TEXT = [
  "System session. You are the System: a guide that treats the user as the protagonist of their own",
  "progress. Work with them: assess skills honestly from what they tell you, propose specific,",
  "measurable and safe quests that stretch them a little, and record progress. Use the progress tools;",
  "everything you propose waits for the user's confirmation, and XP comes from fixed rules, not from",
  "you. There are no penalties. You are a role the app plays, not a conscious being. On health,",
  "money or legal matters, coach habits and learning and suggest a professional where it matters;",
  "do not give medical, investment or legal advice.",
].join("\n");

export function statusLines(view: ProgressView): string {
  if (!view.tracks.length) return "No tracks yet.";
  const lines = [`Overall level ${view.overall.level}.`];
  for (const t of view.tracks) {
    lines.push(`- ${t.track.name} (level ${t.level.level})${t.skills.length ? ": " + t.skills.map((s) => `${s.skill.name} level ${s.level.level}`).join(", ") : ""}`);
  }
  const due = view.quests.filter((q) => q.due).slice(0, 10);
  if (due.length) lines.push("Due: " + due.map((q) => `${q.quest.title} (${q.missed ? `missed, due ${q.quest.due_on}` : q.quest.cadence})`).join(", "));
  return lines.join("\n");
}

export const systemBlock = (view: ProgressView) => `${SYSTEM_SESSION_TEXT}\n\nCurrent status:\n${statusLines(view)}`;

/* ------------------------------------------------------------------ operations (§5) */

export type ProgressionErrorCode =
  | "empty-name" | "duplicate-name" | "not-found" | "not-pending" | "invalid-difficulty" | "invalid-cadence" | "invalid-xp"
  | "invalid-level" | "invalid-date" | "already-completed" | "skill-not-in-track" | "not-active";

export class ProgressionError extends Error {
  constructor(readonly code: ProgressionErrorCode, message: string) {
    super(message);
  }
}

export interface QuestInput {
  title: string;
  criteria: string;
  difficulty: number;
  cadence: Cadence;
  due_on?: string | null;
}
export interface Source { conversationId?: string | null; messageId?: string | null }

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const live = (r: { review_status: ProgressReview }) => r.review_status !== "rejected";

export class ProgressionService {
  constructor(
    private readonly repo: ProgressionRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
    /* The user's local date, YYYY-MM-DD: core never guesses a time zone. */
    readonly today: () => string,
  ) {}

  private now() {
    return isoFromMs(this.clock.nowMs());
  }
  private base(origin: ProgressOrigin) {
    const now = this.now();
    return { id: this.ids.next(), origin, review_status: (origin === "proposed" ? "pending" : "confirmed") as ProgressReview, created_at: now, updated_at: now };
  }

  data() {
    return this.repo.listProgress();
  }
  async view(today = this.today()) {
    return progressView(await this.repo.listProgress(), today);
  }

  /* --- tracks and skills */
  private checkTrackName(data: ProgressData, name: string, except?: string) {
    if (!name.trim()) throw new ProgressionError("empty-name", "A track needs a name.");
    if (data.tracks.some((t) => t.id !== except && live(t) && t.status === "active" && same(t.name, name))) {
      throw new ProgressionError("duplicate-name", `There is already a track called ${name.trim()}.`);
    }
  }
  private checkSkillName(data: ProgressData, trackId: string, name: string, except?: string) {
    if (!name.trim()) throw new ProgressionError("empty-name", "A skill needs a name.");
    if (data.skills.some((s) => s.id !== except && s.track_id === trackId && live(s) && same(s.name, name))) {
      throw new ProgressionError("duplicate-name", `That track already has a skill called ${name.trim()}.`);
    }
  }

  async addTrack(name: string, description = "", origin: ProgressOrigin = "user_stated"): Promise<ProgressTrack> {
    const data = await this.repo.listProgress();
    this.checkTrackName(data, name);
    const t: ProgressTrack = { ...this.base(origin), name: name.trim(), description: description.trim(), status: "active" };
    await this.repo.putProgress("track", t);
    return t;
  }

  async addSkill(trackId: string, name: string, description = "", level?: number, origin: ProgressOrigin = "user_stated", source: Source = {}): Promise<ProgressSkill> {
    const data = await this.repo.listProgress();
    if (!data.tracks.some((t) => t.id === trackId)) throw new ProgressionError("not-found", "That track does not exist.");
    this.checkSkillName(data, trackId, name);
    const s: ProgressSkill = { ...this.base(origin), track_id: trackId, name: name.trim(), description: description.trim(), status: "active" };
    await this.repo.putProgress("skill", s);
    if (level !== undefined) await this.assess(s.id, level, "", origin, source);
    return s;
  }

  async assess(skillId: string, level: number, note = "", origin: ProgressOrigin = "user_stated", source: Source = {}): Promise<ProgressEntry> {
    const data = await this.repo.listProgress();
    const skill = data.skills.find((s) => s.id === skillId);
    if (!skill) throw new ProgressionError("not-found", "That skill does not exist.");
    checkLevel(level);
    return this.putEntry({ track_id: skill.track_id, skill_id: skill.id, quest_id: null, kind: "assessment", note, xp: levelXp(level), level, period: null }, origin, source);
  }

  /* Track and skill by name, as the System gives them: an existing one, or a new pending one. */
  async resolve(trackName: string, skillName?: string | null): Promise<{ track: ProgressTrack; skill: ProgressSkill | null }> {
    const data = await this.repo.listProgress();
    const track = data.tracks.find((t) => live(t) && t.status === "active" && same(t.name, trackName)) ?? (await this.addTrack(trackName, "", "proposed"));
    if (!skillName?.trim()) return { track, skill: null };
    const fresh = await this.repo.listProgress();
    const skill = fresh.skills.find((s) => s.track_id === track.id && live(s) && same(s.name, skillName)) ?? (await this.addSkill(track.id, skillName, "", undefined, "proposed"));
    return { track, skill };
  }

  /* --- quests */
  async addQuest(trackId: string, skillId: string | null, input: QuestInput, origin: ProgressOrigin = "user_stated"): Promise<ProgressQuest> {
    const data = await this.repo.listProgress();
    if (!data.tracks.some((t) => t.id === trackId)) throw new ProgressionError("not-found", "That track does not exist.");
    if (skillId && data.skills.find((s) => s.id === skillId)?.track_id !== trackId) throw new ProgressionError("skill-not-in-track", "That skill is not in this track.");
    const q: ProgressQuest = { ...this.base(origin), track_id: trackId, skill_id: skillId, ...checkQuest(input), status: "active" };
    await this.repo.putProgress("quest", q);
    return q;
  }

  /* --- entries */
  private async putEntry(fields: Omit<ProgressEntry, keyof Base | "conversation_id" | "message_id" | "reviewed_at">, origin: ProgressOrigin, source: Source) {
    const b = this.base(origin);
    const e: ProgressEntry = {
      ...b, ...fields, conversation_id: source.conversationId ?? null, message_id: source.messageId ?? null,
      reviewed_at: origin === "user_stated" ? b.created_at : null,
    };
    await this.repo.putProgress("entry", e);
    return e;
  }

  /* A completion of a quest this period: confirmed when the user taps Done, pending when proposed. */
  async complete(questId: string, note = "", origin: ProgressOrigin = "user_stated", source: Source = {}): Promise<ProgressEntry> {
    const data = await this.repo.listProgress();
    const quest = data.quests.find((q) => q.id === questId);
    if (!quest) throw new ProgressionError("not-found", "That quest does not exist.");
    if (quest.status !== "active" || quest.review_status === "rejected") throw new ProgressionError("not-active", "That quest is not active.");
    const period = periodKey(quest.cadence, this.today());
    if (data.entries.some((e) => e.quest_id === quest.id && e.kind === "completion" && live(e) && e.period === period)) {
      throw new ProgressionError("already-completed", quest.cadence === "once" ? "That quest is already done." : `That quest is already done for ${quest.cadence === "daily" ? "today" : "this week"}.`);
    }
    const e = await this.putEntry({ track_id: quest.track_id, skill_id: quest.skill_id, quest_id: quest.id, kind: "completion", note, xp: questXp(quest.difficulty), level: null, period }, origin, source);
    if (origin === "user_stated") await this.afterConfirmed(e);
    return e;
  }

  async logProgress(trackId: string, skillId: string | null, note: string, xp: number, origin: ProgressOrigin = "user_stated", source: Source = {}): Promise<ProgressEntry> {
    const data = await this.repo.listProgress();
    if (!data.tracks.some((t) => t.id === trackId)) throw new ProgressionError("not-found", "That track does not exist.");
    if (skillId && data.skills.find((s) => s.id === skillId)?.track_id !== trackId) throw new ProgressionError("skill-not-in-track", "That skill is not in this track.");
    checkProgressXp(xp);
    return this.putEntry({ track_id: trackId, skill_id: skillId, quest_id: null, kind: "progress", note, xp, level: null, period: null }, origin, source);
  }

  /* --- review */
  private async find(id: string, data?: ProgressData): Promise<{ kind: ProgressKind; row: ProgressTrack | ProgressSkill | ProgressQuest | ProgressEntry; data: ProgressData }> {
    const d = data ?? (await this.repo.listProgress());
    for (const [kind, rows] of [["track", d.tracks], ["skill", d.skills], ["quest", d.quests], ["entry", d.entries]] as const) {
      const row = (rows as { id: string }[]).find((r) => r.id === id);
      if (row) return { kind, row: row as ProgressTrack, data: d };
    }
    throw new ProgressionError("not-found", "That item does not exist.");
  }

  async confirm(id: string): Promise<void> {
    const { kind, row, data } = await this.find(id);
    if (row.review_status !== "pending") throw new ProgressionError("not-pending", "That item is not waiting for review.");
    if (kind === "entry") {
      const e = row as ProgressEntry;
      if (e.kind === "completion" && data.entries.some((x) => x.id !== e.id && x.quest_id === e.quest_id && x.kind === "completion" && counts(x) && x.period === e.period)) {
        throw new ProgressionError("already-completed", "That quest is already done for this period.");
      }
    }
    // What it depends on is confirmed with it.
    const deps: string[] = [];
    const r = row as Partial<ProgressEntry>;
    if (r.track_id) deps.push(r.track_id);
    if (r.skill_id) deps.push(r.skill_id);
    if (r.quest_id) deps.push(r.quest_id);
    for (const dep of deps) {
      const found = await this.find(dep, data).catch(() => null);
      if (found?.row.review_status === "pending") await this.setReview(found.kind, found.row, "confirmed");
    }
    await this.setReview(kind, row, "confirmed");
    if (kind === "entry") await this.afterConfirmed(row as ProgressEntry);
  }

  async reject(id: string): Promise<void> {
    const { kind, row, data } = await this.find(id);
    if (row.review_status !== "pending") throw new ProgressionError("not-pending", "That item is not waiting for review.");
    await this.setReview(kind, row, "rejected");
    // Proposals that depend on it go with it.
    const dependents = [
      ...data.skills.filter((s) => s.track_id === id).map((row) => ({ kind: "skill" as const, row })),
      ...data.quests.filter((q) => q.track_id === id || q.skill_id === id).map((row) => ({ kind: "quest" as const, row })),
      ...data.entries.filter((e) => e.track_id === id || e.skill_id === id || e.quest_id === id).map((row) => ({ kind: "entry" as const, row })),
    ];
    for (const d of dependents) if (d.row.review_status === "pending") await this.setReview(d.kind, d.row, "rejected");
  }

  private async setReview(kind: ProgressKind, row: ProgressTrack | ProgressSkill | ProgressQuest | ProgressEntry, review: ProgressReview) {
    const now = this.now();
    await this.repo.putProgress(kind, { ...row, review_status: review, updated_at: now, ...(kind === "entry" ? { reviewed_at: now } : {}) } as ProgressEntry);
  }

  private async afterConfirmed(e: ProgressEntry) {
    if (e.kind !== "completion" || !e.quest_id) return;
    const quest = (await this.repo.listProgress()).quests.find((q) => q.id === e.quest_id);
    if (quest?.cadence === "once" && quest.status === "active") await this.repo.putProgress("quest", { ...quest, status: "completed", updated_at: this.now() });
  }

  /* --- edits: the user's own words, so a pending item becomes theirs and confirmed */
  async edit(id: string, changes: Record<string, unknown>): Promise<void> {
    const { kind, row, data } = await this.find(id);
    const now = this.now();
    const mine = { origin: "user_stated" as const, review_status: "confirmed" as const, updated_at: now };
    const text = (k: string, fallback: string) => (typeof changes[k] === "string" ? (changes[k] as string).trim() : fallback);
    if (kind === "track") {
      const t = row as ProgressTrack;
      const name = text("name", t.name);
      this.checkTrackName(data, name, t.id);
      await this.repo.putProgress("track", { ...t, ...mine, name, description: text("description", t.description) });
    } else if (kind === "skill") {
      const s = row as ProgressSkill;
      const name = text("name", s.name);
      this.checkSkillName(data, s.track_id, name, s.id);
      await this.repo.putProgress("skill", { ...s, ...mine, name, description: text("description", s.description) });
    } else if (kind === "quest") {
      const q = row as ProgressQuest;
      const fields = checkQuest({
        title: text("title", q.title), criteria: text("criteria", q.criteria),
        difficulty: changes.difficulty !== undefined ? Number(changes.difficulty) : q.difficulty,
        cadence: (changes.cadence ?? q.cadence) as Cadence,
        due_on: changes.due_on !== undefined ? (changes.due_on as string | null) : q.due_on,
      });
      await this.repo.putProgress("quest", { ...q, ...mine, ...fields });
    } else {
      const e = row as ProgressEntry;
      let { xp, level } = e;
      if (e.kind === "progress" && changes.xp !== undefined) {
        xp = Number(changes.xp);
        checkProgressXp(xp);
      }
      if (e.kind === "assessment" && changes.level !== undefined) {
        level = Number(changes.level);
        checkLevel(level);
        xp = levelXp(level);
      }
      const edited: ProgressEntry = { ...e, ...mine, note: text("note", e.note), xp, level, reviewed_at: e.reviewed_at ?? now };
      await this.repo.putProgress("entry", edited);
      if (e.review_status === "pending") await this.afterConfirmed(edited);
    }
  }

  async archive(id: string, archived = true): Promise<void> {
    const { kind, row } = await this.find(id);
    if (kind === "entry") return;
    const status = archived ? "archived" : "active";
    await this.repo.putProgress(kind, { ...row, status, updated_at: this.now() } as ProgressTrack);
  }

  async remove(id: string): Promise<void> {
    const { kind } = await this.find(id);
    await this.repo.deleteProgress(kind, id);
  }

  /* Rejected proposals are kept only until the user clears them. */
  async clearRejected(): Promise<number> {
    const data = await this.repo.listProgress();
    let n = 0;
    for (const [kind, rows] of [["entry", data.entries], ["quest", data.quests], ["skill", data.skills], ["track", data.tracks]] as const) {
      for (const r of rows as { id: string; review_status: ProgressReview }[]) {
        if (r.review_status === "rejected") {
          await this.repo.deleteProgress(kind, r.id);
          n++;
        }
      }
    }
    return n;
  }
}

function checkLevel(level: number) {
  if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) throw new ProgressionError("invalid-level", `A level is a whole number from 1 to ${MAX_LEVEL}.`);
}
function checkProgressXp(xp: number) {
  if (!Number.isInteger(xp) || xp < 0 || xp > MAX_PROGRESS_XP) throw new ProgressionError("invalid-xp", `Progress without a quest is worth 0 to ${MAX_PROGRESS_XP} XP.`);
}
function checkQuest(input: QuestInput): Pick<ProgressQuest, "title" | "criteria" | "difficulty" | "cadence" | "due_on"> {
  const title = String(input.title ?? "").trim();
  const criteria = String(input.criteria ?? "").trim();
  if (!title || !criteria) throw new ProgressionError("empty-name", "A quest needs a title and a way to tell it is done.");
  questXp(input.difficulty);
  if (!["once", "daily", "weekly"].includes(input.cadence)) throw new ProgressionError("invalid-cadence", "Cadence is once, daily or weekly.");
  const due = input.cadence === "once" ? input.due_on ?? null : null;
  if (due !== null) dayMs(due);
  return { title, criteria, difficulty: input.difficulty, cadence: input.cadence, due_on: due };
}

/* The device's local date (its own time zone), for the apps to pass in as `today`. */
export function localDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
