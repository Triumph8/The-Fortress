/* Any server speaking the OpenAI chat-completions protocol: LM Studio, llama.cpp
   server, Ollama's /v1. All traffic goes through the Egress gateway, which applies
   the network policy; this class never touches the network itself. */

import {
  type CancelSignal, classifyEndpoint, type Egress, type EgressFailure, type GenerateEvent, type GenerateRequest,
  type ModelCapabilities, type ModelProvider, type ProviderConfig, type ProviderStatus, providerError,
} from "@fortress/core";

const CAPABILITIES: ModelCapabilities = { streaming: true, structuredOutput: "none", toolCalling: false, imageInput: false };

export class OpenAICompatibleProvider implements ModelProvider {
  readonly kind = "openai-compatible";
  readonly id: string;
  readonly locality;
  private readonly base: string;
  private readonly contextWindow: number;
  private readonly defaultModel: string;

  constructor(config: ProviderConfig, private readonly egress: Egress) {
    this.id = config.id;
    this.base = config.endpoint.replace(/\/+$/, "");
    this.locality = classifyEndpoint(this.base);
    const cw = config.options.context_window;
    this.contextWindow = typeof cw === "number" && Number.isInteger(cw) && cw >= 512 ? cw : 4096;
    this.defaultModel = typeof config.options.default_model === "string" ? config.options.default_model : "";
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
    return { availability: "available", models: ordered.map((id) => ({ id, contextWindow: this.contextWindow, capabilities: CAPABILITIES })) };
  }

  async *generate(request: GenerateRequest, signal: CancelSignal): AsyncGenerator<GenerateEvent> {
    // Capabilities say structuredOutput "none": servers differ too much to promise it (provider-spec §3).
    if (request.responseSchema) {
      return yield { type: "error", error: { code: "unsupported", retryable: false, message: "Structured output is not supported for OpenAI-compatible servers yet." } };
    }
    const r = await this.egress.sse({
      url: `${this.base}/chat/completions`, method: "POST", purpose: "provider:generate", timeoutMs: 120_000, signal,
      body: {
        model: request.model, messages: request.messages, stream: true,
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        ...(request.maxOutputTokens !== undefined ? { max_tokens: request.maxOutputTokens } : {}),
      },
    });
    if (!r.ok) {
      if (r.code === "cancelled") return yield { type: "done", finishReason: "cancelled", model: request.model };
      return yield { type: "error", error: failureToError(r) };
    }
    let model = request.model;
    let finish: "stop" | "length" | null = null;
    for await (const msg of r.messages) {
      if (msg.data === "[DONE]") break;
      let chunk: { model?: string; error?: { message?: string }; choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[] };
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
      if (typeof delta === "string" && delta) yield { type: "text", delta };
      if (choice?.finish_reason === "length") finish = "length";
      else if (choice?.finish_reason) finish = "stop";
    }
    if (signal.aborted) return yield { type: "done", finishReason: "cancelled", model };
    if (finish === null) return yield { type: "error", error: providerError("network", "The connection closed before the reply finished.", true) };
    yield { type: "done", finishReason: finish, model };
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
