import type { Egress, ModelProvider, ProviderConfig } from "@fortress/core";
import { MockProvider } from "./mock.ts";
import { OpenAICompatibleProvider } from "./openai-compatible.ts";

export { MOCK_MODEL, MockProvider } from "./mock.ts";
export { OpenAICompatibleProvider } from "./openai-compatible.ts";
export { embeddingAccess, OpenAICompatibleEmbeddings } from "./embeddings.ts";

export const PROVIDER_KINDS = ["mock", "openai-compatible"] as const;

/* Build the runtime provider for a stored config. Unknown kinds give null. */
export function buildProvider(config: ProviderConfig, deps: { egress: Egress; pause?: () => Promise<void> }): ModelProvider | null {
  if (config.kind === "mock") return new MockProvider(config.id, deps.pause);
  if (config.kind === "openai-compatible") return new OpenAICompatibleProvider(config, deps.egress);
  return null;
}
