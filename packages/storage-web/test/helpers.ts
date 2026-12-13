import { randomBytes } from "node:crypto";
import {
  ConversationService, createUuidV7, DEFAULT_PERSONA, type GenerateEvent, type ModelProvider,
  type ProviderConfig, type ProviderHandle,
} from "@fortress/core";
import { migrate, SqliteStore } from "../src/index.ts";
import { openMemoryDriver } from "../src/local-driver.ts";

export async function freshStore() {
  const driver = await openMemoryDriver();
  await migrate(driver, "2026-12-13T10:00:00.000Z");
  return { driver, store: new SqliteStore(driver) };
}

/* A clock tests can advance; IDs follow it. */
export function testClock(start = Date.parse("2026-12-13T10:00:00.000Z")) {
  let t = start;
  return { nowMs: () => (t += 1), set: (ms: number) => (t = ms) };
}

export const ids = (clock: { nowMs(): number }) => createUuidV7(() => clock.nowMs(), (n) => new Uint8Array(randomBytes(n)));

/* Scripted provider for orchestration tests (not the product's mock provider). */
export function scripted(
  id: string,
  opts: { locality?: ModelProvider["locality"]; pieces?: string[]; fail?: boolean; available?: boolean; contextWindow?: number } = {},
): ModelProvider & { lastMessages: { role: string; content: string }[] } {
  const p = {
    id,
    kind: "scripted",
    locality: opts.locality ?? "on-device",
    lastMessages: [] as { role: string; content: string }[],
    async discover() {
      return opts.available === false
        ? { availability: "unavailable" as const, reason: "server-unreachable", models: [] }
        : { availability: "available" as const, models: [{ id: `${id}-model`, contextWindow: opts.contextWindow ?? 4096,
            capabilities: { streaming: true, structuredOutput: "none" as const, toolCalling: false, imageInput: false } }] };
    },
    async *generate(req: { model: string; messages: { role: string; content: string }[] }, signal: { aborted: boolean }): AsyncGenerator<GenerateEvent> {
      p.lastMessages = req.messages;
      for (const piece of opts.pieces ?? ["Crystal ", "clear", "."]) {
        if (signal.aborted) return yield { type: "done", finishReason: "cancelled", model: req.model };
        yield { type: "text", delta: piece };
        await new Promise((r) => setTimeout(r, 1));
      }
      if (opts.fail) return yield { type: "error", error: { code: "network", retryable: true, message: "Connection lost." } };
      yield { type: "done", finishReason: "stop", model: req.model };
    },
  };
  return p;
}

export function handle(provider: ModelProvider, enabled = true, options: Record<string, unknown> = {}): ProviderHandle {
  const config: ProviderConfig = {
    id: provider.id, kind: provider.kind, display_name: provider.id, endpoint: "", enabled, options,
    created_at: "2026-12-13T10:00:00.000Z", updated_at: "2026-12-13T10:00:00.000Z",
  };
  return { config, provider };
}

export async function service(handles: ProviderHandle[] = []) {
  const { store, driver } = await freshStore();
  const clock = testClock();
  const svc = new ConversationService({ store, clock, ids: ids(clock), persona: DEFAULT_PERSONA, providers: async () => handles });
  return { store, driver, clock, svc };
}

export async function collect<T>(gen: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of gen) out.push(x);
  return out;
}
