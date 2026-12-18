/* The conversation turn: save the user's message, choose a provider under the
   network policy, assemble the prompt within the model's context, stream the reply,
   and always save what arrived. With a model that can call tools, this is also the
   orchestrator (contracts/tools-spec.md): it offers the agent's tools, decides each call,
   asks the user when the rules say so, runs the tool and records it. */

import type { IdGenerator } from "./ids.ts";
import type { KnowledgeService, SearchHit, SearchResponse } from "./knowledge.ts";
import { contextMemories } from "./memory.ts";
import { DEFAULT_PERSONALITY_ID, type PersonalityService } from "./personality.ts";
import { NETWORK_SETTINGS, selectProvider } from "./policy.ts";
import { PROGRESSION_SETTING, type ProgressionService, systemBlock } from "./progression.ts";
import { assemblePrompt, type PromptReport } from "./prompt.ts";
import type { CancelSignal, ModelInfo, ModelProvider, ProviderStatus, ToolCallRequest, ToolChannel, ToolOutcome } from "./provider.ts";
import { validate } from "./schema.ts";
import { withDefaults } from "./settings.ts";
import type { FortressStore } from "./store.ts";
import {
  type Approver, decideToolCall, MAX_TOOL_CALLS, MAX_TOOL_OUTPUT, cutOutput, REASON_TEXT, resultForModel, type ToolContext, type ToolImpl,
  type ToolRecord, type ToolSource,
} from "./tools.ts";
import type { Clock, Message, Persona, ProviderConfig } from "./types.ts";
import { isoFromMs } from "./types.ts";
import { WEB_HEADER, WEB_REPORT_HEADER, webCitation, type WebFindings, type WebMode, type WebResearcher, webSourcesFooter } from "./web.ts";

export const NEW_CONVERSATION_TITLE = "New conversation";

/* A title from the first line of a message, without Markdown punctuation. Underscores inside a
   word (tool and file names) stay. No lookbehind: the iPhone's JavaScript engine runs this too. */
const WORD = /[A-Za-z0-9\u00C0-\uFFFF]/;
export function titleFrom(text: string): string {
  const line = text.trim().split("\n")[0]!.replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/, "").replace(/[*`~]+/g, "").replace(/_+/g, (m: string, i: number, s: string) => (WORD.test(s[i - 1] ?? "") && WORD.test(s[i + m.length] ?? "") ? m : "")).replace(/\s+/g, " ").trim();
  if (!line) return NEW_CONVERSATION_TITLE;
  return line.length > 60 ? line.slice(0, 59).trimEnd() + "…" : line;
}

export interface ProviderHandle {
  config: ProviderConfig;
  provider: ModelProvider;
}

export type NoticeCode =
  | "not-configured"
  | "policy-blocked"
  | "unavailable"
  | "context-overflow"
  | "provider-error"
  | "web"
  | "cancelled";

export type ChatEvent =
  | { type: "user"; message: Message }
  /* tools: the names offered to the model; null when the model cannot call tools. */
  | { type: "meta"; providerId: string; providerName: string; model: string; fallback: boolean; prompt: PromptReport; tools: string[] | null }
  | { type: "sources"; hits: SearchHit[]; semantic: SearchResponse["semantic"]; included: number }
  /* Web material read for this message (web-spec): included = passages that fitted the prompt. */
  | { type: "web"; findings: WebFindings; included: number }
  | { type: "delta"; text: string }
  | { type: "tool-start"; name: string; title: string }
  | { type: "tool"; message: Message }
  | { type: "notice"; code: NoticeCode; message: string }
  | { type: "done"; message: Message | null };

export interface ConversationDeps {
  store: FortressStore;
  clock: Clock;
  ids: IdGenerator;
  persona: Persona;
  /* All configured providers, already built from their configs. */
  providers: () => Promise<ProviderHandle[]>;
  /* When present, the active personality (and the conversation's agent) replace `persona`. */
  personalities?: PersonalityService;
  /* When present, conversations with the library switched on retrieve reference passages. */
  knowledge?: KnowledgeService;
  /* When present, models that can call tools are offered these sources' tools. */
  tools?: ToolSource[];
  /* When present, conversations in a System session get the System block (progression-spec). */
  progression?: ProgressionService;
  /* When present, a message sent with `web` reads web material first (web-spec, D22). */
  web?: WebResearcher;
}

export interface SendOptions {
  /* Asks the user about a tool call; without one, calls that need asking are not run. */
  approve?: Approver;
  /* Read the web for this message only: answer from it, or write a report (web-spec §4). */
  web?: WebMode;
}

const KNOWLEDGE_RESULTS = 6;

const NOTICES: Record<"not-configured" | "policy-blocked" | "unavailable", string> = {
  "not-configured": "No AI provider is enabled. Your message was saved. Enable one in Settings → Providers.",
  "policy-blocked": "Your network settings block the selected provider, so nothing was sent. Your message was saved. You can change this in Settings → Network.",
  unavailable: "The selected AI provider is not available right now. Your message was saved.",
};

export class ConversationService {
  constructor(private readonly d: ConversationDeps) {}

  private now() {
    return isoFromMs(this.d.clock.nowMs());
  }

  async create(title = NEW_CONVERSATION_TITLE) {
    const now = this.now();
    const c = { id: this.d.ids.next(), title: title.trim() || NEW_CONVERSATION_TITLE, archived: false, created_at: now, updated_at: now };
    await this.d.store.insertConversation(c);
    return c;
  }

  async rename(id: string, title: string) {
    const t = title.trim();
    if (!t) throw new Error("A title cannot be empty.");
    await this.d.store.updateConversation(id, { title: t.slice(0, 500), updated_at: this.now() });
  }

  /* Ask every enabled provider what it can do. Disabled ones are not contacted. */
  async statuses(): Promise<{ handle: ProviderHandle; status: ProviderStatus }[]> {
    const handles = await this.d.providers();
    return Promise.all(
      handles.map(async (handle) => ({
        handle,
        status: handle.config.enabled
          ? await handle.provider.discover()
          : { availability: "unavailable" as const, reason: "disabled", models: [] },
      })),
    );
  }

  async *send(conversationId: string, content: string, signal: CancelSignal, opts: SendOptions = {}): AsyncGenerator<ChatEvent> {
    const { store } = this.d;
    const conversation = await store.getConversation(conversationId);
    if (!conversation) throw new Error("Conversation not found");
    const text = content.trim();
    if (!text) throw new Error("A message cannot be empty.");

    const history = (await store.listMessages(conversationId)).filter(
      (m): m is Message & { role: "user" | "assistant" } => m.role === "user" || m.role === "assistant",
    );
    const userMessage: Message = {
      id: this.d.ids.next(), conversation_id: conversationId, role: "user", content: text,
      provider_id: null, model_id: null, status: "complete", created_at: this.now(),
    };
    await store.insertMessage(userMessage);
    await store.updateConversation(conversationId, {
      updated_at: userMessage.created_at,
      ...(conversation.title === NEW_CONVERSATION_TITLE ? { title: titleFrom(text) } : {}),
    });
    yield { type: "user", message: userMessage };

    const settings = withDefaults(await store.getSettings());
    const statuses = await this.statuses();
    const selection = selectProvider(
      statuses.map(({ handle, status }) => ({
        id: handle.config.id, locality: handle.provider.locality, enabled: handle.config.enabled,
        availability: status.availability, modelCount: status.models.length,
      })),
      settings,
      { defaultProviderId: settings.default_provider_id as string | null },
    );
    if (selection.provider === null) {
      yield { type: "notice", code: selection.reason, message: NOTICES[selection.reason] };
      yield { type: "done", message: null };
      return;
    }
    const chosen = statuses.find((s) => s.handle.config.id === selection.provider)!;
    const preferredModel = typeof chosen.handle.config.options.default_model === "string" ? chosen.handle.config.options.default_model : "";
    const modelInfo: ModelInfo = chosen.status.models.find((m) => m.id === preferredModel) ?? chosen.status.models[0]!;
    const model = preferredModel || modelInfo.id;

    const cs = await store.getConversationSettings(conversationId);
    const collections = cs.knowledge_mode === "collections" ? cs.collection_ids : undefined;
    let domain: string | null = null;
    if (collections?.length === 1) domain = (await store.getCollection(collections[0]!))?.name ?? null;
    const persona = this.d.personalities
      ? await this.d.personalities.compose(settings.active_personality_id as string | null, cs.agent_id, domain)
      : { ...this.d.persona, agentInstructions: null };

    let retrieved: SearchResponse | null = null;
    let web: WebFindings | null = null;
    if (opts.web) {
      // Web material replaces the library for this message (web-spec §4).
      if (!this.d.web) {
        yield { type: "notice", code: "web", message: "Web search is not available in this version of the app. Your message was saved, but not sent." };
        yield { type: "done", message: null };
        return;
      }
      web = settings[NETWORK_SETTINGS.internet] === true ? await this.d.web.research(text, signal) : null;
      if (!web || web.blocked) {
        yield { type: "notice", code: "policy-blocked", message: "Web search needs Internet switched on in Settings → Network. Your message was saved; nothing was sent." };
        yield { type: "done", message: null };
        return;
      }
      if (signal.aborted) {
        yield { type: "notice", code: "cancelled", message: "Stopped before the reply began. Your message was saved." };
        yield { type: "done", message: null };
        return;
      }
    } else if (this.d.knowledge && cs.knowledge_mode !== "off" && !(collections && collections.length === 0)) {
      retrieved = await this.d.knowledge.search(text, collections ? { collectionIds: collections } : {}, KNOWLEDGE_RESULTS);
      await this.d.knowledge.recordRetrieval(retrieved, { conversationId, messageId: userMessage.id });
    }

    const systemSession = !!this.d.progression && settings[PROGRESSION_SETTING] === true && cs.progression === true;
    const progression = systemSession ? systemBlock(await this.d.progression!.view()) : undefined;
    const prompt = assemblePrompt({
      budget: modelInfo.contextWindow,
      // A report needs room to be written.
      ...(opts.web === "report" ? { replyReserve: Math.min(2048, Math.floor(modelInfo.contextWindow / 3)) } : {}),
      persona,
      userName: (settings.user_display_name as string) || undefined,
      agentInstructions: persona.agentInstructions ?? undefined,
      ...(progression ? { progression } : {}),
      memories: contextMemories(await store.listMemories(), { conversationId, agentId: cs.agent_id, project: cs.project }),
      knowledge: web
        ? web.passages.map((p) => ({ citation: webCitation(p), text: p.text }))
        : retrieved?.hits.map((h) => ({ citation: h.citation, text: h.chunk.text })) ?? [],
      ...(web ? { knowledgeHeader: opts.web === "report" ? WEB_REPORT_HEADER : WEB_HEADER } : {}),
      history,
      current: text,
    });
    const included = web ? web.passages.length - prompt.report.dropped.knowledge : retrieved ? retrieved.hits.length - prompt.report.dropped.knowledge : 0;
    if (retrieved) {
      yield { type: "sources", hits: retrieved.hits, semantic: retrieved.semantic, included };
    }
    const webUsed = web && prompt.ok ? web.passages.slice(0, included) : [];
    if (web) {
      yield { type: "web", findings: web, included };
      if (prompt.ok && !webUsed.length) {
        const why = web.problems.length ? ` (${web.problems.join(" ")})` : "";
        yield { type: "notice", code: "web", message: `Nothing usable was found on the web for this message${why}. The reply below is the model's own, without web sources.` };
      }
    }
    if (!prompt.ok) {
      yield { type: "notice", code: "context-overflow", message: `Your message is too long for ${model} (context of about ${modelInfo.contextWindow} tokens). It was saved, but not sent.` };
      yield { type: "done", message: null };
      return;
    }
    const toolRun = prompt.ok && modelInfo.capabilities.toolCalling && this.d.tools?.length
      ? await this.toolChannel({
        conversationId, userMessageId: userMessage.id, project: cs.project,
        agentId: cs.agent_id ?? (settings.active_personality_id as string | null) ?? DEFAULT_PERSONALITY_ID,
        collections: cs.knowledge_mode === "off" ? null : collections ?? [], systemSession, signal,
      }, included > 0, opts.approve)
      : null;
    yield {
      type: "meta", providerId: chosen.handle.config.id, providerName: chosen.handle.config.display_name,
      model, fallback: selection.fallback, prompt: prompt.report, tools: toolRun ? toolRun.channel.definitions.map((t) => t.name) : null,
    };

    let reply = "";
    let replyModel = model;
    let saved = false;
    let status: Message["status"] = "complete";
    const persist = async (): Promise<Message | null> => {
      saved = true;
      if (!reply.trim()) return null;
      const m: Message = {
        id: this.d.ids.next(), conversation_id: conversationId, role: "assistant", content: reply,
        provider_id: chosen.handle.config.id, model_id: replyModel, status, created_at: this.now(),
      };
      await store.insertMessage(m);
      await store.updateConversation(conversationId, { updated_at: m.created_at });
      return m;
    };

    try {
      const request = { model, messages: prompt.messages, ...(toolRun?.channel.definitions.length ? { tools: toolRun.channel } : {}) };
      for await (const ev of chosen.handle.provider.generate(request, signal)) {
        if (ev.type === "text") {
          reply += ev.delta;
          yield { type: "delta", text: ev.delta };
        } else if (ev.type === "tool-call") {
          const impl = toolRun?.byName.get(ev.name);
          yield { type: "tool-start", name: ev.name, title: impl?.definition.title ?? ev.name };
        } else if (ev.type === "tool-result") {
          const m = toolRun?.records.get(ev.id);
          if (m) yield { type: "tool", message: m };
        } else if (ev.type === "done") {
          replyModel = ev.model || model;
          if (ev.finishReason === "cancelled") status = "partial";
          break;
        } else if (ev.type === "error") {
          status = reply ? "partial" : "error";
          const saved = await persist();
          yield { type: "notice", code: "provider-error", message: ev.error.message + (saved ? " The partial reply was kept." : "") };
          yield { type: "done", message: saved };
          return;
        }
      }
      if (signal.aborted) status = "partial";
      if (webUsed.length && reply.trim()) {
        // The pages behind the numbers, kept with the reply (web-spec §5).
        const footer = webSourcesFooter(webUsed);
        reply += footer;
        yield { type: "delta", text: footer };
      }
      if (status === "partial") yield { type: "notice", code: "cancelled", message: "Stopped. The reply so far was kept." };
      yield { type: "done", message: await persist() };
    } finally {
      // Consumer stopped listening (e.g. view closed) before we finished: keep what arrived.
      if (!saved) {
        status = "partial";
        await persist();
      }
    }
  }

  /* The tools offered this turn and the orchestrator that handles each call (tools-spec §3–§5). */
  private async toolChannel(ctx: ToolContext, taintedAtStart: boolean, approve: Approver | undefined) {
    const { store } = this.d;
    const grants = new Map((await store.listToolGrants(ctx.agentId ?? undefined)).map((g) => [g.tool_id, g.mode]));
    const byName = new Map<string, ToolImpl>();
    for (const source of this.d.tools ?? []) {
      for (const impl of await source.list(ctx)) {
        if (byName.has(impl.definition.name)) continue; // names are unique per request; the first source wins
        if (decideToolCall(impl.definition, grants.get(impl.definition.id), false).decision === "deny") continue;
        byName.set(impl.definition.name, impl);
      }
    }
    const records = new Map<string, Message>();
    let tainted = taintedAtStart;
    let calls = 0;

    const audit = (kind: "tool" | "approval", detail: Record<string, unknown>) =>
      store.appendAudit({ id: this.d.ids.next(), at: this.now(), kind, detail });
    const record = async (callId: string, r: ToolRecord) => {
      const m: Message = {
        id: this.d.ids.next(), conversation_id: ctx.conversationId, role: "tool", content: JSON.stringify({ ...r, output: cutOutput(r.output, MAX_TOOL_OUTPUT) }),
        provider_id: null, model_id: null, status: r.status === "error" ? "error" : "complete", created_at: this.now(),
      };
      await store.insertMessage(m);
      records.set(callId, m);
    };

    const call = async (c: ToolCallRequest, signal: CancelSignal): Promise<ToolOutcome> => {
      const impl = byName.get(c.name);
      const args = (c.arguments && typeof c.arguments === "object" && !Array.isArray(c.arguments) ? c.arguments : {}) as Record<string, unknown>;
      const base = { tool: impl?.definition.id ?? c.name, title: impl?.definition.title ?? c.name, arguments: c.arguments };
      const fail = async (message: string, extra: Partial<ToolRecord> = {}): Promise<ToolOutcome> => {
        await record(c.id, { ...base, decision: "deny", reason: "allowed", approved: null, status: "error", output: message, ...extra });
        return { ok: false, content: `Error: ${message}` };
      };
      if (++calls > MAX_TOOL_CALLS) return fail("Tool limit reached for this message.");
      if (!impl) return fail(`There is no tool named ${c.name}.`);
      const problem = typeof c.arguments === "object" && c.arguments !== null && !Array.isArray(c.arguments)
        ? validate(impl.definition.parameters, c.arguments)
        : "the arguments must be an object";
      if (problem) return fail(`The arguments do not match ${c.name}'s parameters (${problem}).`);

      const def = impl.definition;
      const decided = decideToolCall(def, grants.get(def.id), tainted);
      let reason: ToolRecord["reason"] = decided.reason;
      let approved: boolean | null = null;
      let allowed = decided.decision === "run";
      if (decided.decision === "ask") {
        if (!approve) reason = "no-approver";
        else {
          approved = await approve({ tool: def, arguments: args, reason: decided.reason });
          await audit("approval", { tool: def.id, risk: def.risk, arguments: args, reason: decided.reason, allowed: approved, conversation_id: ctx.conversationId });
          allowed = approved;
          if (!approved) reason = "declined";
        }
      }
      if (!allowed) {
        const output = `The user did not allow this call (${REASON_TEXT[reason]}).`;
        await record(c.id, { ...base, decision: decided.decision, reason, approved, status: "denied", output });
        await audit("tool", { tool: def.id, risk: def.risk, decision: decided.decision, reason, status: "denied", conversation_id: ctx.conversationId });
        return { ok: false, content: output };
      }
      const started = Date.now();
      let output: string;
      let ok = true;
      try {
        output = await impl.run(args, { ...ctx, signal });
      } catch (e) {
        ok = false;
        output = e instanceof Error ? e.message : String(e);
      }
      // Outside tools' errors are outside text too: quoted, and they taint the turn like results.
      if (def.untrustedOutput) tainted = true;
      await record(c.id, { ...base, decision: decided.decision, reason, approved, status: ok ? "ok" : "error", output });
      await audit("tool", {
        tool: def.id, risk: def.risk, decision: decided.decision, reason, status: ok ? "ok" : "error", ms: Date.now() - started, conversation_id: ctx.conversationId,
      });
      return ok ? { ok: true, content: resultForModel(def, output) } : { ok: false, content: `Error: ${resultForModel(def, output)}` };
    };

    const channel: ToolChannel = {
      definitions: [...byName.values()].map((t) => ({ name: t.definition.name, description: t.definition.description, parameters: t.definition.parameters })),
      call,
    };
    return { channel, byName, records };
  }
}
