/* The System's tools (contracts/progression-spec.md §6). Offered only in a System session
   (ToolContext.systemSession). Every write is a proposal that waits for the user's review on the
   Progress screen; XP comes from the formulas in progression.ts, never from the model. */

import { type Cadence, entrySummary, MAX_PROGRESS_XP, ProgressionError, type ProgressionService, progressView, questXp } from "./progression.ts";
import { type ToolDefinition, ToolError, type ToolImpl, type ToolSource } from "./tools.ts";

const tool = (name: string, title: string, description: string, risk: ToolDefinition["risk"], parameters: Record<string, unknown>): ToolDefinition => ({
  id: `fortress.${name}`, name, title, description, risk, parameters, untrustedOutput: false, origin: { kind: "builtin" },
});
const str = (description: string) => ({ type: "string", description });

export const PROGRESSION_TOOLS = {
  progress_status: tool(
    "progress_status", "Progress status",
    "The user's confirmed tracks, skills with levels and XP, active quests (due, missed, streaks) and recent progress, with ids.",
    "read", { type: "object", properties: {} },
  ),
  propose_track: tool(
    "propose_track", "Propose a track", "Propose a new area to track (for example Fitness or Cooking). It waits for the user's review.", "write-local",
    { type: "object", properties: { name: str("Short name."), description: str("What it covers.") }, required: ["name"] },
  ),
  propose_assessment: tool(
    "propose_assessment", "Propose an assessment",
    "Propose the user's current level (1 = beginner) in a skill, from what they told you. Creates the skill if new. It waits for the user's review.",
    "write-local",
    {
      type: "object",
      properties: {
        track: str("Track name."), skill: str("Skill name."),
        level: { type: "integer", minimum: 1, maximum: 100, description: "Assessed level, 1 = beginner; 5 = solid; 10 = advanced." },
        evidence: str("What the assessment is based on, in one or two sentences."),
      },
      required: ["track", "skill", "level", "evidence"],
    },
  ),
  propose_quest: tool(
    "propose_quest", "Propose a quest",
    "Propose a specific, measurable, safe goal. Difficulty 1-5 sets the XP (10, 25, 50, 100, 200). It waits for the user's review.",
    "write-local",
    {
      type: "object",
      properties: {
        track: str("Track name."), skill: str("Skill name, if it trains one."), title: str("The quest, short."),
        criteria: str("How the user can tell it is done."),
        difficulty: { type: "integer", minimum: 1, maximum: 5, description: "1 easy … 5 very hard, for this user." },
        cadence: { type: "string", enum: ["once", "daily", "weekly"], description: "once, daily or weekly." },
        due_on: str("For a once quest: the date it is due, YYYY-MM-DD (optional)."),
      },
      required: ["track", "title", "criteria", "difficulty", "cadence"],
    },
  ),
  log_progress: tool(
    "log_progress", "Log progress",
    `Record something the user reported doing. With quest_id it proposes completing that quest (XP by its difficulty). Without, a progress entry in a track (and skill) worth 0-${MAX_PROGRESS_XP} XP. It waits for the user's review.`,
    "write-local",
    {
      type: "object",
      properties: {
        quest_id: str("The quest's id (from progress_status), if it completes a quest."),
        track: str("Track name, when there is no quest."), skill: str("Skill name, optional."),
        note: str("What the user did."),
        xp: { type: "integer", minimum: 0, maximum: MAX_PROGRESS_XP, description: "Without a quest: how much it is worth." },
      },
      required: ["note"],
    },
  ),
} as const satisfies Record<string, ToolDefinition>;

const WAITS = "It waits on the Progress screen for the user's review; nothing counts until they confirm it.";

export function progressionTools(service: ProgressionService): ToolSource {
  const T = PROGRESSION_TOOLS;
  const guard = async (f: () => Promise<string>) => {
    try {
      return await f();
    } catch (e) {
      if (e instanceof ProgressionError) throw new ToolError(e.message);
      throw e;
    }
  };
  const impls: ToolImpl[] = [
    {
      definition: T.progress_status,
      run: () => guard(async () => {
        const data = await service.data();
        const v = progressView(data, service.today());
        if (!v.tracks.length) return `Today is ${v.today}. No confirmed tracks yet.${v.pending.length ? ` ${v.pending.length} proposals wait for review.` : ""}`;
        const lines = [`Today is ${v.today}. Overall level ${v.overall.level} (${v.overall.xp} XP).`];
        for (const t of v.tracks) {
          lines.push(`Track ${t.track.name} (id ${t.track.id}): level ${t.level.level}, ${t.level.xp} XP`);
          for (const s of t.skills) lines.push(`  Skill ${s.skill.name} (id ${s.skill.id}): level ${s.level.level}, ${s.level.into}/${s.level.span} XP to next`);
        }
        if (v.quests.length) lines.push("Active quests:");
        for (const q of v.quests) {
          const state = q.missed ? `missed (due ${q.quest.due_on})` : q.doneThisPeriod ? "done this period" : q.due ? "due" : "open";
          lines.push(`  ${q.quest.title} (id ${q.quest.id}) in ${q.trackName}: ${q.quest.cadence}, difficulty ${q.quest.difficulty} (${q.xp} XP), ${state}${q.streak ? `, streak ${q.streak}` : ""}`);
        }
        if (v.recent.length) lines.push("Recent:", ...v.recent.slice(0, 10).map((e) => `  ${e.created_at.slice(0, 10)} ${entrySummary(e, data)}`));
        if (v.pending.length) lines.push(`${v.pending.length} proposals wait for review.`);
        return lines.join("\n");
      }),
    },
    {
      definition: T.propose_track,
      run: (args) => guard(async () => {
        const t = await service.addTrack(String(args.name ?? ""), String(args.description ?? ""), "proposed");
        return `Proposed the track ${t.name}. ${WAITS}`;
      }),
    },
    {
      definition: T.propose_assessment,
      run: (args, ctx) => guard(async () => {
        const { skill } = await service.resolve(String(args.track ?? ""), String(args.skill ?? ""));
        await service.assess(skill!.id, Number(args.level), String(args.evidence ?? ""), "proposed", { conversationId: ctx.conversationId, messageId: ctx.userMessageId });
        return `Proposed: ${skill!.name} at level ${Number(args.level)}. ${WAITS}`;
      }),
    },
    {
      definition: T.propose_quest,
      run: (args) => guard(async () => {
        const { track, skill } = await service.resolve(String(args.track ?? ""), typeof args.skill === "string" ? args.skill : null);
        const q = await service.addQuest(track.id, skill?.id ?? null, {
          title: String(args.title ?? ""), criteria: String(args.criteria ?? ""), difficulty: Number(args.difficulty),
          cadence: args.cadence as Cadence, due_on: typeof args.due_on === "string" && args.due_on ? args.due_on : null,
        }, "proposed");
        return `Proposed the quest "${q.title}" (${q.cadence}, ${questXp(q.difficulty)} XP). ${WAITS}`;
      }),
    },
    {
      definition: T.log_progress,
      run: (args, ctx) => guard(async () => {
        const source = { conversationId: ctx.conversationId, messageId: ctx.userMessageId };
        const note = String(args.note ?? "");
        if (typeof args.quest_id === "string" && args.quest_id) {
          const e = await service.complete(args.quest_id, note, "proposed", source);
          return `Proposed completing the quest (+${e.xp} XP). ${WAITS}`;
        }
        if (typeof args.track !== "string" || !args.track.trim()) throw new ToolError("Give a quest_id, or a track for progress without a quest.");
        const { track, skill } = await service.resolve(args.track, typeof args.skill === "string" ? args.skill : null);
        const e = await service.logProgress(track.id, skill?.id ?? null, note, Number(args.xp ?? 0), "proposed", source);
        return `Proposed a progress entry (+${e.xp} XP). ${WAITS}`;
      }),
    },
  ];
  return {
    list: async (ctx) => (ctx.systemSession ? impls : []),
    catalog: async () => impls.map((t) => t.definition),
  };
}
