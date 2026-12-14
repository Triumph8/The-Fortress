/* Deterministic test provider (contracts/provider-spec.md §4). Not AI, and says so. */

import type { CancelSignal, GenerateEvent, GenerateRequest, ModelProvider, ProviderStatus } from "@fortress/core";

export const MOCK_MODEL = "fortress-mock";

export class MockProvider implements ModelProvider {
  readonly kind = "mock";
  readonly locality = "on-device" as const;

  /* `pause` runs between pieces so the UI can show streaming; tests pass a no-op. */
  constructor(readonly id: string, private readonly pause: () => Promise<void> = async () => {}) {}

  async discover(): Promise<ProviderStatus> {
    return {
      availability: "available",
      models: [{ id: MOCK_MODEL, contextWindow: 4096,
        capabilities: { streaming: true, structuredOutput: "none", toolCalling: false, imageInput: false } }],
    };
  }

  async *generate(request: GenerateRequest, signal: CancelSignal): AsyncGenerator<GenerateEvent> {
    if (request.responseSchema) {
      return yield { type: "error", error: { code: "unsupported", retryable: false, message: "The test provider does not do structured output." } };
    }
    const last = [...request.messages].reverse().find((m) => m.role === "user")?.content ?? "";
    const pieces = `Test provider (not AI). You said: "${last}"`.match(/[^ ]+ *| +/g) ?? [];
    for (let i = 0; i < pieces.length; i++) {
      if (signal.aborted) return yield { type: "done", finishReason: "cancelled", model: MOCK_MODEL };
      yield { type: "text", delta: pieces[i]! };
      if (i === 0 && last === "/fail") {
        return yield { type: "error", error: { code: "internal", retryable: false, message: "The test provider failed on purpose (/fail)." } };
      }
      await this.pause();
    }
    if (signal.aborted) return yield { type: "done", finishReason: "cancelled", model: MOCK_MODEL };
    yield { type: "done", finishReason: "stop", model: MOCK_MODEL };
  }
}
