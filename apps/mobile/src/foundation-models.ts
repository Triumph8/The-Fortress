/* The bridge to Apple's on-device model: the native module in modules/fortress-foundation-models
   (Swift, FoundationModels) seen through the platform-neutral FoundationModelsBridge that the
   shared provider uses. Each request gets an id; the module sends that request's events as
   "onEvent" until a done or error. Returns null when the module is not in this build (tests,
   Expo Go), so the app works the same without it. */

import type { FoundationModelsBridge, FoundationModelsEvent, FoundationModelsStatus } from "@fortress/providers";
import { requireOptionalNativeModule } from "expo";

type NativeEvent = FoundationModelsEvent & { id: string };

interface FoundationModelsNative {
  addListener(event: "onEvent", listener: (e: NativeEvent) => void): { remove(): void };
  status(): Promise<FoundationModelsStatus>;
  start(id: string, request: string): void;
  cancel(id: string): void;
  toolResult(callId: string, output: string): void;
}

export const NATIVE_MODULE_NAME = "FortressFoundationModels";

export function nativeFoundationModels(
  load: () => FoundationModelsNative | null = () => requireOptionalNativeModule<FoundationModelsNative>(NATIVE_MODULE_NAME),
): FoundationModelsBridge | null {
  const mod = load();
  if (!mod) return null;
  return bridgeOver(mod);
}

/* Exported for tests, which pass a scripted module. */
export function bridgeOver(mod: Pick<FoundationModelsNative, "status" | "start" | "cancel" | "addListener" | "toolResult">): FoundationModelsBridge {
  const handlers = new Map<string, (e: FoundationModelsEvent) => void>();
  mod.addListener("onEvent", (e: NativeEvent) => {
    const handler = handlers.get(e.id);
    if (!handler) return;
    if (e.type === "done" || e.type === "error") handlers.delete(e.id);
    const { id: _id, ...event } = e;
    handler(event as FoundationModelsEvent);
  });
  let next = 0;
  return {
    status: () => mod.status(),
    run(request, onEvent) {
      const id = `fm-${Date.now().toString(36)}-${(next++).toString(36)}`;
      handlers.set(id, onEvent);
      try {
        mod.start(id, JSON.stringify(request));
      } catch (e) {
        handlers.delete(id);
        onEvent({ type: "error", code: "internal", retryable: false, message: `Apple's model could not start: ${e instanceof Error ? e.message : String(e)}` });
      }
      return {
        cancel() {
          if (handlers.has(id)) mod.cancel(id);
        },
        toolResult(callId, output) {
          if (handlers.has(id)) mod.toolResult(callId, output);
        },
      };
    },
  };
}
