/* Open models run on the iPhone with MLX (M6b) as a ModelProvider (provider-spec §3, §5). Like
   apple-foundation.ts this file is platform-neutral: it talks to an `MlxBridge`, which the iPhone
   app implements over its native module (apps/mobile/modules/fortress-mlx) and tests implement
   with a script. The model runs in-process on the phone, so the provider is on-device and never
   touches the network gateway. Downloading a model is separate (apps/mobile/src/mlx-models.ts): it
   goes through the gateway, only when the person asks.

   Config: `options.model` is an MLX_CATALOG id. The provider is available only once that model's
   files are on the phone and checked. Text only: no structured output, no tools (yet). */

import {
  type CancelSignal, type GenerateEvent, type GenerateRequest, type ModelInfo, type ModelProvider, providerError,
  type ProviderConfig, type ProviderErrorCode, type ProviderStatus,
} from "@fortress/core";
import { type MlxCatalogModel, mlxModel } from "./mlx-catalog.ts";

/* What the native side reports about the device. */
export interface MlxStatus {
  availability: "available" | "unavailable";
  reason?: string; // "simulator", "ios-too-old", "no-metal", "not-in-build"
  memoryBytes?: number; // the app's memory budget as iOS reports it, when known
}

export type MlxEvent =
  | { type: "text"; delta: string }
  | { type: "done"; finishReason: "stop" | "length" | "cancelled" }
  | { type: "error"; code: string; retryable: boolean; message: string };

export interface MlxRequest {
  directory: string; // the model's folder on the phone
  family: MlxCatalogModel["family"];
  messages: GenerateRequest["messages"];
  temperature?: number;
  maxOutputTokens?: number;
  contextWindow: number;
}

export interface MlxBridge {
  status(): Promise<MlxStatus>;
  run(request: MlxRequest, onEvent: (e: MlxEvent) => void): { cancel(): void };
}

/* Which catalog models are on the phone, checked, and where. */
export interface MlxInstalled {
  directory(modelId: string): Promise<string | null>;
  /* The catalog entry for an id, when the app uses a catalog other than MLX_CATALOG (tests). */
  model?(modelId: string): MlxCatalogModel | undefined;
}

const UNAVAILABLE: Record<string, string> = {
  simulator: "MLX models cannot run in the iOS Simulator (it lacks the GPU features MLX needs). They run on the iPhone itself.",
  "ios-too-old": "MLX models need iOS 17 or later.",
  "no-metal": "This device's GPU cannot run MLX models.",
  "not-in-build": "This build of the app does not include MLX.",
};

const ERROR_CODES = new Set<ProviderErrorCode>(["unavailable", "context-overflow", "guardrail", "cancelled", "network", "policy-blocked", "unsupported", "internal"]);

export function mlxModelInfo(m: MlxCatalogModel): ModelInfo {
  return { id: m.id, contextWindow: m.contextWindow, capabilities: { streaming: true, structuredOutput: "none", toolCalling: false, imageInput: false } };
}

/* Qwen3 may think aloud between <think> tags; the Fortress asks it not to, and drops any that
   still arrive, across chunk boundaries. Exported for tests. */
export function thinkFilter(): (chunk: string) => string {
  let inside = false;
  let carry = "";
  return (chunk) => {
    let s = carry + chunk;
    carry = "";
    let out = "";
    while (s) {
      const tag = inside ? "</think>" : "<think>";
      const at = s.indexOf(tag);
      if (at >= 0) {
        if (!inside) out += s.slice(0, at);
        s = s.slice(at + tag.length);
        inside = !inside;
        continue;
      }
      // Keep a possible partial tag for the next chunk.
      let keep = 0;
      for (let k = Math.min(tag.length - 1, s.length); k > 0; k--) if (tag.startsWith(s.slice(-k))) { keep = k; break; }
      if (!inside) out += s.slice(0, s.length - keep);
      carry = s.slice(s.length - keep);
      s = "";
    }
    return out;
  };
}

export class MlxProvider implements ModelProvider {
  readonly kind = "mlx";
  readonly locality = "on-device" as const;
  readonly id: string;
  private readonly model: MlxCatalogModel | null;

  constructor(config: ProviderConfig, private readonly bridge: MlxBridge, private readonly installed: MlxInstalled) {
    this.id = config.id;
    const id = String(config.options.model ?? "");
    this.model = (installed.model ? installed.model(id) : mlxModel(id)) ?? null;
  }

  async discover(): Promise<ProviderStatus> {
    const m = this.model;
    if (!m) return { availability: "unavailable", reason: "unknown-model", message: "This provider names a model the app does not know.", models: [] };
    try {
      const st = await this.bridge.status();
      if (st.availability !== "available") {
        const reason = st.reason ?? "unknown";
        return { availability: "unavailable", reason, message: UNAVAILABLE[reason] ?? `MLX is not available (${reason}).`, models: [] };
      }
      if (!(await this.installed.directory(m.id))) {
        return { availability: "needs-user-action", reason: "not-downloaded", message: `${m.title} is not on this iPhone yet. Download it in Settings → On-device models.`, models: [] };
      }
      return { availability: "available", models: [mlxModelInfo(m)] };
    } catch (e) {
      return { availability: "unavailable", reason: "internal", message: `Could not check MLX: ${e instanceof Error ? e.message : String(e)}`, models: [] };
    }
  }

  async *generate(request: GenerateRequest, signal: CancelSignal): AsyncGenerator<GenerateEvent> {
    const m = this.model;
    const model = m?.id ?? "mlx";
    if (!m) return yield { type: "error", error: providerError("unavailable", "This provider names a model the app does not know.") };
    if (request.responseSchema) return yield { type: "error", error: providerError("unsupported", "MLX models here do not do structured output.") };
    const directory = await this.installed.directory(m.id);
    if (!directory) return yield { type: "error", error: providerError("unavailable", `${m.title} is not on this iPhone yet. Download it in Settings → On-device models.`) };
    if (signal.aborted) return yield { type: "done", finishReason: "cancelled", model };

    const queue: MlxEvent[] = [];
    let wake: (() => void) | null = null;
    const push = (e: MlxEvent) => {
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
    let handle: ReturnType<MlxBridge["run"]>;
    try {
      handle = this.bridge.run({
        directory, family: m.family, messages: request.messages, contextWindow: m.contextWindow,
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        ...(request.maxOutputTokens !== undefined ? { maxOutputTokens: request.maxOutputTokens } : {}),
      }, push);
    } catch (e) {
      return yield { type: "error", error: providerError("internal", `The MLX model could not start: ${e instanceof Error ? e.message : String(e)}`) };
    }
    const visible = m.family === "qwen3" ? thinkFilter() : (s: string) => s;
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
          const delta = visible(e.delta);
          if (delta) yield { type: "text", delta };
        } else if (e.type === "done") {
          return yield { type: "done", finishReason: e.finishReason, model };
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
}
