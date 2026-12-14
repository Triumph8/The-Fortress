/* Deterministic test provider (contracts/provider-spec.md §4). Not AI, and says so.
   "/tool <name> <JSON arguments>" makes it call that tool once (tools-spec §6), so the
   orchestrator, permissions and approvals can be tried without a model. */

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
        capabilities: { streaming: true, structuredOutput: "none", toolCalling: true, imageInput: false } }],
    };
  }

  async *generate(request: GenerateRequest, signal: CancelSignal): AsyncGenerator<GenerateEvent> {
    if (request.responseSchema) {
      return yield { type: "error", error: { code: "unsupported", retryable: false, message: "The test provider does not do structured output." } };
    }
    const last = [...request.messages].reverse().find((m) => m.role === "user")?.content ?? "";
    let reply = `Test provider (not AI). You said: "${last}"`;
    const tool = /^\/tool\s+([A-Za-z0-9_-]+)\s*([\s\S]*)$/.exec(last.trim());
    if (tool && request.tools) {
      const [, name, rawArgs] = tool as unknown as [string, string, string];
      let args: unknown = {};
      try {
        args = rawArgs.trim() ? JSON.parse(rawArgs) : {};
      } catch {
        args = rawArgs.trim();
      }
      const id = "call-1";
      yield { type: "tool-call", id, name, arguments: args };
      const outcome = await request.tools.call({ id, name, arguments: args }, signal);
      yield { type: "tool-result", id, ok: outcome.ok };
      if (signal.aborted) return yield { type: "done", finishReason: "cancelled", model: MOCK_MODEL };
      const text = outcome.content.length > 200 ? outcome.content.slice(0, 200) + "…" : outcome.content;
      reply = `Test provider (not AI). ${name} ${outcome.ok ? "returned" : "failed"}: "${text}"`;
    }
    const pieces = reply.match(/[^ ]+ *| +/g) ?? [];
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
