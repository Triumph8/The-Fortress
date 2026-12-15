/* Progression (D10, contracts/progression-spec.md) over real SQLite: the user's own records count at
   once, the System's proposals only once confirmed; quests, periods and streaks; deleting; export;
   and the System session (off unless both the setting and the conversation say so). */
import {
  type ApprovalRequest, buildBundle, builtinTools, ConversationService, DEFAULT_PERSONA, type GenerateEvent, type GenerateRequest, type ModelProvider,
  parseBundle, PersonalityService, ProgressionError, ProgressionService, progressionTools, type ToolOutcome,
} from "@fortress/core";
import { describe, expect, it } from "vitest";
import { collect, freshStore, handle, ids, testClock } from "./helpers.ts";

const never = { aborted: false, addEventListener() {}, removeEventListener() {} };

async function setup(today = "2026-12-15") {
  const { store } = await freshStore();
  const clock = testClock();
  const idg = ids(clock);
  let day = today;
  const progression = new ProgressionService(store, clock, idg, () => day);
  return { store, clock, idg, progression, setDay: (d: string) => (day = d) };
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return e instanceof ProgressionError ? e.code : String(e);
  }
};

describe("records and XP", () => {
  it("the user's own track, skill (with a level) and quest count at once; Done adds the formula's XP once per period", async () => {
    const { progression, setDay } = await setup();
    const fitness = await progression.addTrack("Fitness", "Strength and running");
    expect(await code(progression.addTrack(" fitness "))).toBe("duplicate-name");
    const running = await progression.addSkill(fitness.id, "Running", "", 3);
    const run = await progression.addQuest(fitness.id, running.id, { title: "Run 5 km", criteria: "5 km in one go", difficulty: 3, cadence: "daily" });

    let v = await progression.view();
    expect(v.tracks[0]!.skills[0]!.level).toMatchObject({ level: 3, xp: 300 });
    expect(v.quests[0]).toMatchObject({ due: true, streak: 0, xp: 50 });

    await progression.complete(run.id, "Felt good");
    expect(await code(progression.complete(run.id))).toBe("already-completed");
    v = await progression.view();
    expect(v.tracks[0]!.skills[0]!.level).toMatchObject({ level: 3, xp: 350, into: 50, span: 300 });
    expect(v.quests[0]).toMatchObject({ due: false, doneThisPeriod: true, streak: 1 });
    expect(v.overall.level).toBe(3);

    setDay("2026-12-16");
    await progression.complete(run.id);
    expect((await progression.view()).quests[0]!.streak).toBe(2);
    setDay("2026-12-18"); // missed the 17th: the streak resets, nothing is taken away
    v = await progression.view();
    expect(v.quests[0]).toMatchObject({ streak: 0, due: true });
    expect(v.tracks[0]!.skills[0]!.level.xp).toBe(400);
  });

  it("a once quest is completed by its confirmed completion; past its date it shows as missed", async () => {
    const { progression } = await setup();
    const t = await progression.addTrack("Cooking");
    const bread = await progression.addQuest(t.id, null, { title: "Bake bread", criteria: "A loaf", difficulty: 2, cadence: "once", due_on: "2026-12-14" });
    expect((await progression.view()).quests[0]).toMatchObject({ missed: true, due: true });
    await progression.complete(bread.id);
    expect((await progression.data()).quests[0]!.status).toBe("completed");
    expect((await progression.view()).tracks[0]!.level.xp).toBe(25); // an entry with no skill counts for the track
    expect(await code(progression.addQuest(t.id, null, { title: "x", criteria: "y", difficulty: 6, cadence: "once" }))).toBe("invalid-difficulty");
    expect(await code(progression.addQuest(t.id, null, { title: "x", criteria: "y", difficulty: 1, cadence: "once", due_on: "2026-02-30" }))).toBe("invalid-date");
    expect(await code(progression.logProgress(t.id, null, "x", 26))).toBe("invalid-xp");
  });

  it("proposals count only once confirmed; confirming one confirms what it depends on; rejecting a track rejects its proposals", async () => {
    const { progression } = await setup();
    const { track, skill } = await progression.resolve("Finance", "Budgeting");
    await progression.assess(skill!.id, 2, "Tracks spending sometimes", "proposed");
    const q = await progression.addQuest(track.id, skill!.id, { title: "Log every expense", criteria: "7 days logged", difficulty: 2, cadence: "weekly" }, "proposed");
    let v = await progression.view();
    expect(v.tracks).toEqual([]);
    expect(v.pending.map((p) => p.kind)).toEqual(["track", "skill", "quest", "entry"]);

    await progression.confirm(q.id); // brings the track and skill with it
    v = await progression.view();
    expect(v.tracks.map((t) => t.track.name)).toEqual(["Finance"]);
    expect(v.tracks[0]!.skills[0]!.level.xp).toBe(0); // the assessment is still pending
    expect(v.pending.map((p) => p.kind)).toEqual(["entry"]);
    expect(await code(progression.confirm(q.id))).toBe("not-pending");

    const other = await progression.resolve("Social", "Small talk");
    await progression.reject(other.track.id);
    const data = await progression.data();
    expect(data.skills.find((s) => s.id === other.skill!.id)!.review_status).toBe("rejected");
    expect(await progression.clearRejected()).toBe(2);
  });

  it("editing a proposal makes it the user's; deleting a skill deletes its entries, deleting a quest keeps them", async () => {
    const { progression } = await setup();
    const t = await progression.addTrack("Learning");
    const s = await progression.addSkill(t.id, "Spanish");
    const e = await progression.assess(s.id, 4, "", "proposed");
    await progression.edit(e.id, { level: 2 });
    expect((await progression.data()).entries[0]).toMatchObject({ origin: "user_stated", review_status: "confirmed", xp: 100, level: 2 });
    const q = await progression.addQuest(t.id, s.id, { title: "Lesson", criteria: "One lesson", difficulty: 1, cadence: "daily" });
    await progression.complete(q.id);
    await progression.remove(q.id);
    expect((await progression.data()).entries.map((x) => x.quest_id)).toEqual([null, null]);
    await progression.remove(s.id);
    expect((await progression.data()).entries).toEqual([]);
    await progression.remove(t.id);
    expect(await progression.data()).toEqual({ tracks: [], skills: [], quests: [], entries: [] });
  });

  it("is exported and imported (bundle v4) with references checked", async () => {
    const { store, progression } = await setup();
    const t = await progression.addTrack("Fitness");
    const s = await progression.addSkill(t.id, "Push-ups", "", 2);
    const q = await progression.addQuest(t.id, s.id, { title: "50 push-ups", criteria: "In sets", difficulty: 2, cadence: "daily" });
    await progression.complete(q.id);
    const files = buildBundle(await store.exportData(), "0.4.0", "2026-12-15T10:00:00.000Z");
    const parsed = parseBundle(files);
    if (!parsed.ok) throw new Error(parsed.error.message);
    const { store: other } = await freshStore();
    await other.importData(parsed.data, "skip");
    expect(await other.listProgress()).toEqual(await store.listProgress());

    const broken = { ...files, "data/progress_quests.jsonl": (files["data/progress_quests.jsonl"] as string).replace(t.id, "0193c0de-9999-7aaa-8bbb-000000000001") };
    expect(parseBundle(broken)).toMatchObject({ ok: false, error: { code: "dangling-reference", file: "data/progress_quests.jsonl" } });
  });
});

/* TEST DOUBLE, not a model: makes the given tool calls, then answers. */
function caller(calls: { name: string; arguments: unknown }[]) {
  const p = {
    id: "caller", kind: "scripted", locality: "on-device" as const,
    request: null as GenerateRequest | null,
    outcomes: [] as ToolOutcome[],
    async discover() {
      return { availability: "available" as const, models: [{ id: "caller-model", contextWindow: 8192, capabilities: { streaming: true, structuredOutput: "none" as const, toolCalling: true, imageInput: false } }] };
    },
    async *generate(req: GenerateRequest): AsyncGenerator<GenerateEvent> {
      p.request = req;
      for (let i = 0; i < calls.length && req.tools; i++) {
        const id = `c${i}`;
        yield { type: "tool-call", id, name: calls[i]!.name, arguments: calls[i]!.arguments };
        const outcome = await req.tools.call({ id, name: calls[i]!.name, arguments: calls[i]!.arguments }, never);
        p.outcomes.push(outcome);
        yield { type: "tool-result", id, ok: outcome.ok };
      }
      yield { type: "text", delta: "Done." };
      yield { type: "done", finishReason: "stop", model: "caller-model" };
    },
  };
  return p satisfies ModelProvider;
}

describe("System sessions", () => {
  async function chat(provider: ModelProvider) {
    const { store, clock, idg, progression } = await setup();
    const personalities = new PersonalityService(store, clock, idg);
    await personalities.ensureDefault();
    const svc = new ConversationService({
      store, clock, ids: idg, persona: DEFAULT_PERSONA, providers: async () => [handle(provider)], personalities, progression,
      tools: [builtinTools({ store, clock, ids: idg }), progressionTools(progression)],
    });
    const c = await svc.create();
    const asked: ApprovalRequest[] = [];
    const approve = async (r: ApprovalRequest) => (asked.push(r), true);
    return { store, svc, progression, c, asked, approve };
  }
  const offered = (p: ReturnType<typeof caller>) => p.request?.tools?.definitions.map((d) => d.name) ?? [];
  const systemText = (p: ReturnType<typeof caller>) => p.request!.messages[0]!.content;

  it("off unless both the setting and the conversation say so: no System block, no progress tools", async () => {
    for (const [enabled, session] of [[false, false], [false, true], [true, false]] as const) {
      const p = caller([]);
      const { store, svc, c } = await chat(p);
      await store.setSetting("progression.enabled", enabled);
      await store.putConversationSettings({ ...(await store.getConversationSettings(c.id)), progression: session });
      await collect(svc.send(c.id, "Hi", never));
      expect(systemText(p)).not.toContain("System session");
      expect(offered(p).filter((n) => n.startsWith("propose_") || n.startsWith("progress") || n === "log_progress")).toEqual([]);
    }
  });

  it("in a session the System sees the status, proposes through its tools after asking, and nothing counts until confirmed", async () => {
    const p = caller([
      { name: "propose_assessment", arguments: { track: "Fitness", skill: "Running", level: 2, evidence: "Runs 3 km twice a week." } },
      { name: "propose_quest", arguments: { track: "Fitness", skill: "Running", title: "Run 4 km", criteria: "4 km without stopping", difficulty: 2, cadence: "weekly" } },
      { name: "log_progress", arguments: { track: "Fitness", note: "Stretched for 10 minutes", xp: 5 } },
    ]);
    const { store, svc, c, progression, asked, approve } = await chat(p);
    await store.setSetting("progression.enabled", true);
    await store.putConversationSettings({ ...(await store.getConversationSettings(c.id)), progression: true });
    await collect(svc.send(c.id, "I want to get fitter. I run 3 km twice a week.", never, { approve }));

    expect(systemText(p)).toContain("System session. You are the System");
    expect(systemText(p)).toContain("Current status:\nNo tracks yet.");
    expect(offered(p)).toEqual(expect.arrayContaining(["progress_status", "propose_track", "propose_assessment", "propose_quest", "log_progress"]));
    expect(asked.map((a) => a.tool.name)).toEqual(["propose_assessment", "propose_quest", "log_progress"]); // write-local asks by default
    expect(p.outcomes.every((o) => o.ok && o.content.includes("nothing counts until they confirm"))).toBe(true);

    let v = await progression.view();
    expect(v.tracks).toEqual([]);
    expect(v.pending.map((x) => x.summary)).toEqual([
      "New track: Fitness", "New skill in Fitness: Running", "Quest: Run 4 km (weekly, difficulty 2, 25 XP)",
      "Assessment: Running at level 2 (100 XP): Runs 3 km twice a week.", "Progress in Fitness (+5 XP): Stretched for 10 minutes",
    ]);
    for (const x of v.pending.filter((x) => x.kind === "entry")) await progression.confirm(x.row.id);
    v = await progression.view();
    expect(v.tracks[0]).toMatchObject({ track: { name: "Fitness" }, level: { xp: 105 } });
    expect(v.pending.map((x) => x.kind)).toEqual(["quest"]);

    // The next message's System block shows the confirmed status.
    await collect(svc.send(c.id, "How am I doing?", never, { approve }));
    expect(systemText(p)).toContain("Overall level 2.\n- Fitness (level 2): Running level 2");
  });
});
