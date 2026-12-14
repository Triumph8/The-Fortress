/* Apple's on-device model (FoundationModels, iOS 26+) as a ModelProvider (provider-spec §3, §5).
   This file is platform-neutral: it talks to a `FoundationModelsBridge`, which the iPhone app
   implements over its native module (apps/mobile/modules/fortress-foundation-models) and tests
   implement with a script. The model runs in-process on the phone, so the provider is on-device
   and never touches the network gateway.

   Tools (contracts/tools-spec.md §6): the tools whose arguments fit Apple's generation schema go
   with the request. When the model calls one, the native side sends "tool-call" and waits; this
   provider hands the call to the orchestrator and sends its answer back with toolResult. */

import {
  type CancelSignal, checkResponseSchema, checkStructuredValue, type GenerateEvent, type GenerateRequest, type ModelInfo,
  type ModelProvider, providerError, type ProviderErrorCode, type ProviderStatus, type ResponseSchema, type ToolSpec,
} from "@fortress/core";

export const APPLE_MODEL = "apple-on-device";
/* Used when the system does not report the size (before iOS 26.4). Apple documents 4,096 tokens. */
export const APPLE_DEFAULT_CONTEXT = 4096;

/* What the native side reports. `reason` is one of the UNAVAILABLE keys below, or another string. */
export interface FoundationModelsStatus {
  availability: "available" | "unavailable";
  reason?: string;
  contextSize?: number;
}

/* What the native side sends while answering one request. */
export type FoundationModelsEvent =
  | { type: "text"; delta: string }
  | { type: "structured"; json: string }
  | { type: "tool-call"; callId: string; name: string; arguments: string }
  | { type: "tools-skipped"; names: string[] }
  | { type: "done"; finishReason: "stop" | "cancelled" }
  | { type: "error"; code: string; retryable: boolean; message: string };

/* The request as sent to the native side. `x-order` on each object schema keeps the property order,
   which matters: the model writes properties in that order. */
export interface FoundationModelsRequest {
  messages: GenerateRequest["messages"];
  temperature?: number;
  maxOutputTokens?: number;
  schema?: unknown;
  tools?: ToolSpec[];
}

export interface FoundationModelsBridge {
  status(): Promise<FoundationModelsStatus>;
  /* Starts one request; events for it go to `onEvent` until a `done` or `error`. */
  run(request: FoundationModelsRequest, onEvent: (e: FoundationModelsEvent) => void): { cancel(): void; toolResult(callId: string, output: string): void };
}

/* Unavailable reasons, mapped to provider status (provider-spec §1). */
const UNAVAILABLE: Record<string, { availability: ProviderStatus["availability"]; message: string }> = {
  "device-not-eligible": { availability: "unavailable", message: "This device can't run Apple Intelligence, so Apple's on-device model is not available." },
  "apple-intelligence-off": { availability: "needs-user-action", message: "Turn on Apple Intelligence in the iPhone's Settings → Apple Intelligence & Siri." },
  "model-not-ready": { availability: "preparing", message: "Apple's model is still downloading or getting ready. Check again later." },
  "ios-too-old": { availability: "unavailable", message: "Apple's on-device model needs iOS 26 or later." },
};

const ERROR_CODES = new Set<ProviderErrorCode>(["unavailable", "context-overflow", "guardrail", "cancelled", "network", "policy-blocked", "unsupported", "internal"]);

export function appleModelInfo(contextSize?: number): ModelInfo {
  return {
    id: APPLE_MODEL,
    contextWindow: contextSize && contextSize > 0 ? contextSize : APPLE_DEFAULT_CONTEXT,
    capabilities: { streaming: true, structuredOutput: "guided", toolCalling: true, imageInput: false },
  };
}

/* A tool's arguments as Apple's model can generate them: an object with no properties, or one
   that fits the structured-output subset. Others are not offered (tools-spec §6). */
export function appleToolParameters(parameters: Record<string, unknown>): unknown | null {
  const props = parameters.properties;
  if (parameters.type === "object" && (props === undefined || (typeof props === "object" && props !== null && Object.keys(props).length === 0))) {
    return { type: "object", properties: {} };
  }
  const s = parameters as unknown as ResponseSchema;
  return checkResponseSchema(s) ? null : withPropertyOrder(s);
}

/* Adds `x-order` (property order) to every object schema, for the native side. */
export function withPropertyOrder(s: ResponseSchema): unknown {
  if (s.type === "object") {
    return { ...s, "x-order": Object.keys(s.properties), properties: Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, withPropertyOrder(v)])) };
  }
  if (s.type === "array") return { ...s, items: withPropertyOrder(s.items) };
  return s;
}

export class AppleFoundationProvider implements ModelProvider {
  readonly kind = "apple-foundation";
  readonly locality = "on-device" as const;

  constructor(readonly id: string, private readonly bridge: FoundationModelsBridge) {}

  async discover(): Promise<ProviderStatus> {
    try {
      const st = await this.bridge.status();
      if (st.availability === "available") return { availability: "available", models: [appleModelInfo(st.contextSize)] };
      const reason = st.reason ?? "unknown";
      const known = UNAVAILABLE[reason];
      return { availability: known?.availability ?? "unavailable", reason, message: known?.message ?? `Apple's on-device model is not available (${reason}).`, models: [] };
    } catch (e) {
      return { availability: "unavailable", reason: "internal", message: `Could not ask iOS about Apple's model: ${e instanceof Error ? e.message : String(e)}`, models: [] };
    }
  }

  async *generate(request: GenerateRequest, signal: CancelSignal): AsyncGenerator<GenerateEvent> {
    const model = APPLE_MODEL;
    if (request.responseSchema) {
      const problem = checkResponseSchema(request.responseSchema);
      if (problem) return yield { type: "error", error: providerError("unsupported", `This structured-output schema is not supported: ${problem}`) };
    }
    if (signal.aborted) return yield { type: "done", finishReason: "cancelled", model };

    // Native events are pushed; this generator pulls. A small queue joins the two.
    const queue: FoundationModelsEvent[] = [];
    let wake: (() => void) | null = null;
    const push = (e: FoundationModelsEvent) => {
      queue.push(e);
      wake?.();
      wake = null;
    };
    let aborted = false;
    const onAbort = () => {
      aborted = true;
      wake?.();
      wake = null;
    };

    const native: FoundationModelsRequest = {
      messages: request.messages,
      ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
      ...(request.maxOutputTokens !== undefined ? { maxOutputTokens: request.maxOutputTokens } : {}),
      ...(request.responseSchema ? { schema: withPropertyOrder(request.responseSchema) } : {}),
    };
    const channel = request.tools && !request.responseSchema ? request.tools : null;
    if (channel) {
      const tools = channel.definitions.flatMap((d) => {
        const parameters = appleToolParameters(d.parameters);
        return parameters === null ? [] : [{ name: d.name, description: d.description, parameters: parameters as Record<string, unknown> }];
      });
      if (tools.length) native.tools = tools;
    }
    let handle: ReturnType<FoundationModelsBridge["run"]>;
    try {
      handle = this.bridge.run(native, push);
    } catch (e) {
      return yield { type: "error", error: providerError("internal", `Apple's model could not start: ${e instanceof Error ? e.message : String(e)}`) };
    }
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      for (;;) {
        if (aborted) {
          handle.cancel();
          return yield { type: "done", finishReason: "cancelled", model };
        }
        const e = queue.shift();
        if (!e) {
          await new Promise<void>((r) => (wake = r));
          continue;
        }
        if (e.type === "text") {
          if (e.delta) yield { type: "text", delta: e.delta };
        } else if (e.type === "structured") {
          yield this.structured(request.responseSchema, e.json);
        } else if (e.type === "tools-skipped") {
          continue; // tools Swift could not describe to the model; it answers without them
        } else if (e.type === "tool-call") {
          let args: unknown = e.arguments;
          try {
            args = JSON.parse(e.arguments);
          } catch {
            // passed on as text; the orchestrator's argument check refuses it
          }
          if (!channel) {
            handle.toolResult(e.callId, "No tools are available.");
            continue;
          }
          yield { type: "tool-call", id: e.callId, name: e.name, arguments: args };
          const out = await channel.call({ id: e.callId, name: e.name, arguments: args }, signal);
          yield { type: "tool-result", id: e.callId, ok: out.ok };
          handle.toolResult(e.callId, out.content);
        } else if (e.type === "done") {
          return yield { type: "done", finishReason: e.finishReason === "cancelled" ? "cancelled" : "stop", model };
        } else {
          const code = ERROR_CODES.has(e.code as ProviderErrorCode) ? (e.code as ProviderErrorCode) : "internal";
          if (code === "cancelled") return yield { type: "done", finishReason: "cancelled", model };
          return yield { type: "error", error: providerError(code, e.message, e.retryable) };
        }
      }
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  }

  private structured(schema: ResponseSchema | undefined, json: string): GenerateEvent {
    if (!schema) return { type: "error", error: providerError("internal", "Apple's model sent a structured reply that was not asked for.") };
    let value: unknown;
    try {
      value = JSON.parse(json);
    } catch {
      return { type: "error", error: providerError("internal", "Apple's model sent a structured reply that is not valid JSON.", true) };
    }
    const checked = checkStructuredValue(schema, value);
    if (!checked.ok) return { type: "error", error: providerError("internal", `Apple's model sent a structured reply that does not match the schema (${checked.problem}).`, true) };
    return { type: "structured", value: checked.value };
  }
}
