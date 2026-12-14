/* The model-provider contract (contracts/provider-spec.md). */

import type { ResponseSchema } from "./structured.ts";

export type Locality = "on-device" | "local-network" | "internet";

export type Availability = "available" | "unavailable" | "preparing" | "needs-user-action";

export interface ModelCapabilities {
  streaming: boolean;
  structuredOutput: "none" | "json-mode" | "json-schema" | "guided";
  toolCalling: boolean;
  imageInput: boolean;
}

export interface ModelInfo {
  id: string;
  contextWindow: number;
  maxOutputTokens?: number;
  capabilities: ModelCapabilities;
}

export interface ProviderStatus {
  availability: Availability;
  reason?: string;
  message?: string;
  models: ModelInfo[];
}

export interface ChatTurn {
  role: "system" | "user" | "assistant";
  content: string;
}

/* A tool as the model sees it (tools-spec §6). */
export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCallRequest {
  id: string;
  name: string;
  arguments: unknown;
}

/* What the orchestrator gives back: content is already worded for the model. */
export interface ToolOutcome {
  ok: boolean;
  content: string;
}

export interface ToolChannel {
  definitions: ToolSpec[];
  /* The orchestrator: decides, asks, runs and records. Providers only relay. */
  call(call: ToolCallRequest, signal: CancelSignal): Promise<ToolOutcome>;
}

export interface GenerateRequest {
  model: string;
  messages: ChatTurn[];
  temperature?: number;
  maxOutputTokens?: number;
  /* Structured output (provider-spec §5): when set, the provider replies with one `structured`
     event instead of text, or with an `unsupported` error if it cannot. */
  responseSchema?: ResponseSchema;
  /* Tools the model may call (tools-spec §6); only sent to models that report toolCalling. */
  tools?: ToolChannel;
}

export type ProviderErrorCode =
  | "unavailable"
  | "context-overflow"
  | "guardrail"
  | "cancelled"
  | "network"
  | "policy-blocked"
  | "unsupported"
  | "internal";

export interface ProviderError {
  code: ProviderErrorCode;
  retryable: boolean;
  message: string;
}

export type GenerateEvent =
  | { type: "text"; delta: string }
  | { type: "structured"; value: unknown }
  | { type: "tool-call"; id: string; name: string; arguments: unknown }
  | { type: "tool-result"; id: string; ok: boolean }
  | { type: "done"; finishReason: "stop" | "length" | "cancelled"; model: string }
  | { type: "error"; error: ProviderError };

/* Structural subset of the DOM AbortSignal, so core needs no DOM types. */
export interface CancelSignal {
  readonly aborted: boolean;
  addEventListener(type: "abort", listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: "abort", listener: () => void): void;
}

export interface ModelProvider {
  readonly id: string;
  readonly kind: string;
  readonly locality: Locality;
  discover(): Promise<ProviderStatus>;
  generate(request: GenerateRequest, signal: CancelSignal): AsyncIterable<GenerateEvent>;
}

export const providerError = (code: ProviderErrorCode, message: string, retryable = false): ProviderError => ({
  code,
  message,
  retryable,
});
