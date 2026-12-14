import { DEFAULT_PERSONALITY_ID } from "@fortress/core";
import { MIGRATIONS } from "@fortress/storage";

export { DEFAULT_PERSONALITY_ID };
export const MIGRATIONS_LATEST = MIGRATIONS[MIGRATIONS.length - 1]!.version;
