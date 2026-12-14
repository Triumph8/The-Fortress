/* The conversation turn: save the user's message, choose a provider under the
   network policy, assemble the prompt within the model's context, stream the reply,
   and always save what arrived. */

import type { IdGenerator } from "./ids.ts";
import type { KnowledgeService, SearchHit, SearchResponse } from "./knowledge.ts";
import { contextMemories } from "./memory.ts";
import type { PersonalityService } from "./personality.ts";
import { selectProvider } from "./policy.ts";
import { assemblePrompt, type PromptReport } from "./prompt.ts";
import type { CancelSignal, ModelInfo, ModelProvider, ProviderStatus } from "./provider.ts";
import { withDefaults } from "./settings.ts";
import type { FortressStore } from "./store.ts";
import type { Clock, Message, Persona, ProviderConfig } from "./types.ts";
import { isoFromMs } from "./types.ts";

export const NEW_CONVERSATION_TITLE = "New conversation";

/* A title from the first line of a message, without Markdown punctuation. */
export function titleFrom(text: string): string {
  const line = text.trim().split("\n")[0]!.replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/, "").replace(/[*_`~]+/g, "").replace(/\s+/g, " ").trim();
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
  | "cancelled";

export type ChatEvent =
  | { type: "user"; message: Message }
  | { type: "meta"; providerId: string; providerName: string; model: string; fallback: boolean; prompt: PromptReport }
  | { type: "sources"; hits: SearchHit[]; semantic: SearchResponse["semantic"]; included: number }
  | { type: "delta"; text: string }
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

  async *send(conversationId: string, content: string, signal: CancelSignal): AsyncGenerator<ChatEvent> {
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
    if (this.d.knowledge && cs.knowledge_mode !== "off" && !(collections && collections.length === 0)) {
      retrieved = await this.d.knowledge.search(text, collections ? { collectionIds: collections } : {}, KNOWLEDGE_RESULTS);
      await this.d.knowledge.recordRetrieval(retrieved, { conversationId, messageId: userMessage.id });
    }

    const prompt = assemblePrompt({
      budget: modelInfo.contextWindow,
      persona,
      userName: (settings.user_display_name as string) || undefined,
      agentInstructions: persona.agentInstructions ?? undefined,
      memories: contextMemories(await store.listMemories(), { conversationId, agentId: cs.agent_id, project: cs.project }),
      knowledge: retrieved?.hits.map((h) => ({ citation: h.citation, text: h.chunk.text })) ?? [],
      history,
      current: text,
    });
    if (retrieved) {
      yield { type: "sources", hits: retrieved.hits, semantic: retrieved.semantic, included: retrieved.hits.length - prompt.report.dropped.knowledge };
    }
    if (!prompt.ok) {
      yield { type: "notice", code: "context-overflow", message: `Your message is too long for ${model} (context of about ${modelInfo.contextWindow} tokens). It was saved, but not sent.` };
      yield { type: "done", message: null };
      return;
    }
    yield {
      type: "meta", providerId: chosen.handle.config.id, providerName: chosen.handle.config.display_name,
      model, fallback: selection.fallback, prompt: prompt.report,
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
      for await (const ev of chosen.handle.provider.generate({ model, messages: prompt.messages }, signal)) {
        if (ev.type === "text") {
          reply += ev.delta;
          yield { type: "delta", text: ev.delta };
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
}
