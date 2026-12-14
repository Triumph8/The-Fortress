import type { Egress, ModelProvider, ProviderConfig } from "@fortress/core";
import { AppleFoundationProvider, type FoundationModelsBridge } from "./apple-foundation.ts";
import { MockProvider } from "./mock.ts";
import { OpenAICompatibleProvider } from "./openai-compatible.ts";

export { MOCK_MODEL, MockProvider } from "./mock.ts";
export { OpenAICompatibleProvider } from "./openai-compatible.ts";
export {
  APPLE_DEFAULT_CONTEXT, APPLE_MODEL, AppleFoundationProvider, appleModelInfo, type FoundationModelsBridge, type FoundationModelsEvent,
  type FoundationModelsRequest, type FoundationModelsStatus, withPropertyOrder,
} from "./apple-foundation.ts";
export { embeddingAccess, OpenAICompatibleEmbeddings } from "./embeddings.ts";

export const PROVIDER_KINDS = ["mock", "openai-compatible", "apple-foundation"] as const;

export interface ProviderDeps {
  egress: Egress;
  pause?: () => Promise<void>;
  /* Apple’s on-device model; only the iPhone app has one. */
  foundationModels?: FoundationModelsBridge | null;
}

/* Build the runtime provider for a stored config. Unknown kinds, and kinds this platform cannot
   run (Apple’s model outside the iPhone app), give null. */
export function buildProvider(config: ProviderConfig, deps: ProviderDeps): ModelProvider | null {
  if (config.kind === "mock") return new MockProvider(config.id, deps.pause);
  if (config.kind === "openai-compatible") return new OpenAICompatibleProvider(config, deps.egress);
  if (config.kind === "apple-foundation") return deps.foundationModels ? new AppleFoundationProvider(config.id, deps.foundationModels) : null;
  return null;
}
