/* Known settings, their types and defaults. Unknown keys are rejected. */

import { NETWORK_SETTINGS } from "./policy.ts";
import type { Settings } from "./types.ts";

type Kind = "string" | "boolean" | "string-or-null";

export const SETTINGS: Record<string, { kind: Kind; default: unknown; maxLength?: number }> = {
  user_display_name: { kind: "string", default: "", maxLength: 100 },
  default_provider_id: { kind: "string-or-null", default: null },
  reduce_motion: { kind: "boolean", default: false },
  active_personality_id: { kind: "string-or-null", default: null }, // null = the default core personality
  embedding_provider_id: { kind: "string-or-null", default: null }, // null = semantic search off
  library_seeded: { kind: "boolean", default: false }, // the initial collections were created once
  "progression.enabled": { kind: "boolean", default: false }, // D10: progression and System sessions (off by default)
  [NETWORK_SETTINGS.localNetwork]: { kind: "boolean", default: false },
  [NETWORK_SETTINGS.internet]: { kind: "boolean", default: false },
};

export class SettingError extends Error {}

export function checkSetting(key: string, value: unknown): void {
  const spec = SETTINGS[key];
  if (!spec) throw new SettingError(`Unknown setting: ${key}`);
  const ok =
    (spec.kind === "string" && typeof value === "string") ||
    (spec.kind === "boolean" && typeof value === "boolean") ||
    (spec.kind === "string-or-null" && (value === null || typeof value === "string"));
  if (!ok) throw new SettingError(`Setting ${key} must be ${spec.kind}`);
  if (typeof value === "string" && spec.maxLength !== undefined && value.length > spec.maxLength) {
    throw new SettingError(`Setting ${key} is too long`);
  }
}

/* Stored values over defaults; unknown or ill-typed stored values fall back to the default. */
export function withDefaults(stored: Settings): Settings {
  const out: Settings = {};
  for (const [key, spec] of Object.entries(SETTINGS)) {
    let v = stored[key];
    try {
      if (v === undefined) throw new SettingError();
      checkSetting(key, v);
    } catch {
      v = spec.default;
    }
    out[key] = v;
  }
  return out;
}
