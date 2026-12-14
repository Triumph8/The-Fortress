/* Any server speaking the OpenAI chat-completions protocol: LM Studio, llama.cpp
   server, Ollama's /v1. All traffic goes through the Egress gateway, which applies
   the network policy; this class never touches the network itself.

   Tool calling is off unless the person switches it on for this provider (option
   tool_calling), since whether it works depends on the model loaded. When on, the
   tools go out in OpenAI's "tools" form; each call the model makes is handed to the
   orchestrator (which decides, asks and runs it) and the result goes back as a "tool"
   message, until the model answers in text (contracts/tools-spec.md §6). */

import {
  type CancelSignal, classifyEndpoint, type Egress, type EgressFailure, type GenerateEvent, type GenerateRequest,
  type ModelCapabilities, type ModelProvider, type ProviderConfig, type ProviderStatus, providerError, type ToolChannel,
} from "@fortress/core";

const CAPABILITIES: ModelCapabilities = { streaming: true, structuredOutput: "none", toolCalling: false, imageInput: false };
/* Requests to the server for one reply at most; the orchestrator also limits calls per message. */
export const MAX_TOOL_ROUNDS = 10;

interface Chunk {
  model?: string;
  error?: { message?: string };
  choices?: {
    delta?: { content?: string | null; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] };
    finish_reason?: string | null;
  }[];
}

export class OpenAICompatibleProvider implements ModelProvider {
  readonly kind = "openai-compatible";
  readonly id: string;
  readonly locality;
  private readonly base: string;
  private readonly contextWindow: number;
  private readonly defaultModel: string;
  private readonly capabilities: ModelCapabilities;

  constructor(config: ProviderConfig, private readonly egress: Egress) {
    this.id = config.id;
    this.base = config.endpoint.replace(/\/+$/, "");
    this.locality = classifyEndpoint(this.base);
    const cw = config.options.context_window;
    this.contextWindow = typeof cw === "number" && Number.isInteger(cw) && cw >= 512 ? cw : 4096;
    this.defaultModel = typeof config.options.default_model === "string" ? config.options.default_model : "";
    this.capabilities = { ...CAPABILITIES, toolCalling: config.options.tool_calling === true };
  }

  async discover(): Promise<ProviderStatus> {
    const r = await this.egress.json({ url: `${this.base}/models`, method: "GET", purpose: "provider:discover", timeoutMs: 5000 });
    if (!r.ok) return unavailable(r);
    const data = (r.data as { data?: unknown }).data;
    const ids = Array.isArray(data)
      ? data.map((m) => (m as { id?: unknown }).id).filter((id): id is string => typeof id === "string" && id.length > 0)
      : null;
    if (ids === null) return { availability: "unavailable", reason: "bad-response", message: "The server's model list was not understood.", models: [] };
    if (ids.length === 0) {
      return { availability: "needs-user-action", reason: "no-models", message: "The server is running but has no model loaded.", models: [] };
    }
    // The configured default first, so selection picks it.
    const ordered = this.defaultModel && ids.includes(this.defaultModel) ? [this.defaultModel, ...ids.filter((i) => i !== this.defaultModel)] : ids;
    return { availability: "available", models: ordered.map((id) => ({ id, contextWindow: this.contextWindow, capabilities: this.capabilities })) };
  }

  async *generate(request: GenerateRequest, signal: CancelSignal): AsyncGenerator<GenerateEvent> {
    // Capabilities say structuredOutput "none": servers differ too much to promise it (provider-spec §3).
    if (request.responseSchema) {
      return yield { type: "error", error: { code: "unsupported", retryable: false, message: "Structured output is not supported for OpenAI-compatible servers yet." } };
    }
    const tools: ToolChannel | null = this.capabilities.toolCalling && request.tools?.definitions.length ? request.tools : null;
    const messages: unknown[] = [...request.messages];
    let model = request.model;
    for (let round = 1; ; round++) {
      const offer = tools !== null && round <= MAX_TOOL_ROUNDS;
      const r = await this.egress.sse({
        url: `${this.base}/chat/completions`, method: "POST", purpose: "provider:generate", timeoutMs: 120_000, signal,
        body: {
          model: request.model, messages, stream: true,
          ...(offer ? { tools: tools.definitions.map((d) => ({ type: "function", function: { name: d.name, description: d.description, parameters: d.parameters } })) } : {}),
          ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
          ...(request.maxOutputTokens !== undefined ? { max_tokens: request.maxOutputTokens } : {}),
        },
      });
      if (!r.ok) {
        if (r.code === "cancelled") return yield { type: "done", finishReason: "cancelled", model };
        return yield { type: "error", error: failureToError(r) };
      }
      let finish: "stop" | "length" | null = null;
      let text = "";
      // Calls arrive in pieces, keyed by index; the arguments are a JSON string split across chunks.
      const calls: { id: string; name: string; args: string }[] = [];
      for await (const msg of r.messages) {
        if (msg.data === "[DONE]") break;
        let chunk: Chunk;
        try {
          chunk = JSON.parse(msg.data);
        } catch {
          continue; // ignore keep-alives or unknown lines
        }
        if (chunk.error) {
          return yield { type: "error", error: providerError("internal", chunk.error.message ?? "The server reported an error.") };
        }
        if (typeof chunk.model === "string" && chunk.model) model = chunk.model;
        const choice = chunk.choices?.[0];
        const delta = choice?.delta?.content;
        if (typeof delta === "string" && delta) {
          text += delta;
          yield { type: "text", delta };
        }
        for (const tc of choice?.delta?.tool_calls ?? []) {
          const slot = (calls[tc.index ?? 0] ??= { id: "", name: "", args: "" });
          if (tc.id) slot.id = tc.id;
          if (tc.function?.name) slot.name += tc.function.name;
          if (tc.function?.arguments) slot.args += tc.function.arguments;
        }
        if (choice?.finish_reason === "length") finish = "length";
        else if (choice?.finish_reason) finish = "stop";
      }
      if (signal.aborted) return yield { type: "done", finishReason: "cancelled", model };
      if (finish === null) return yield { type: "error", error: providerError("network", "The connection closed before the reply finished.", true) };
      const asked = calls.filter((c) => c && c.name);
      if (!offer || asked.length === 0 || finish === "length") return yield { type: "done", finishReason: finish, model };

      asked.forEach((c, i) => { c.id ||= `call-${round}-${i + 1}`; });
      messages.push({
        role: "assistant", content: text || null,
        tool_calls: asked.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.args || "{}" } })),
      });
      for (const c of asked) {
        const args = parseArguments(c.args);
        yield { type: "tool-call", id: c.id, name: c.name, arguments: args };
        const out = await tools.call({ id: c.id, name: c.name, arguments: args }, signal);
        yield { type: "tool-result", id: c.id, ok: out.ok };
        messages.push({ role: "tool", tool_call_id: c.id, content: out.content });
        if (signal.aborted) return yield { type: "done", finishReason: "cancelled", model };
      }
      if (text) yield { type: "text", delta: "\n\n" };
    }
  }
}

/* Arguments the model wrote. Text that is not JSON is passed on as it is, and the
   orchestrator's argument check turns it down with a message the model can act on. */
function parseArguments(raw: string): unknown {
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function unavailable(f: EgressFailure): ProviderStatus {
  const reason = f.code === "policy-blocked" ? "policy-blocked" : f.code === "http" ? "server-error" : "server-unreachable";
  return { availability: "unavailable", reason, message: f.message, models: [] };
}

function failureToError(f: EgressFailure) {
  if (f.code === "policy-blocked") return providerError("policy-blocked", f.message);
  if (f.code === "http" && f.status === 400 && /context|too long|token/i.test(f.message)) return providerError("context-overflow", f.message);
  return providerError(f.code === "http" ? "unavailable" : "network", f.message, f.code !== "http");
}
