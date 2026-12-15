import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { checkSetting, createUuidV7, DEFAULT_PERSONA, SettingError, titleFrom, UUID_V7, withDefaults } from "../src/index.ts";

describe("UUIDv7", () => {
  it("is well-formed, time-ordered and monotonic within a millisecond", () => {
    let t = 1765620000000;
    const gen = createUuidV7(() => t, (n) => new Uint8Array(randomBytes(n)));
    const ids = Array.from({ length: 500 }, (_, i) => { if (i % 100 === 0) t += 1; return gen.next(); });
    ids.forEach((id) => expect(id).toMatch(UUID_V7));
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("stays ordered if the clock goes backwards", () => {
    let t = 2_000_000;
    const gen = createUuidV7(() => t, (n) => new Uint8Array(randomBytes(n)));
    const a = gen.next();
    t -= 1000;
    const b = gen.next();
    expect(b > a).toBe(true);
  });

  it("encodes the timestamp in the first 48 bits", () => {
    const gen = createUuidV7(() => 0x0193c0de1111, () => new Uint8Array(16));
    expect(gen.next().startsWith("0193c0de-1111-7")).toBe(true);
  });
});

describe("settings", () => {
  it("network switches default to off and bad stored values fall back", () => {
    const s = withDefaults({ "network.internet.enabled": "yes", user_display_name: "Kal", junk: 1 });
    expect(s).toEqual({
      user_display_name: "Kal", default_provider_id: null, reduce_motion: false,
      "network.local_network.enabled": false, "network.internet.enabled": false,
      active_personality_id: null, embedding_provider_id: null, library_seeded: false, "progression.enabled": false,
    });
  });

  it("rejects unknown keys and wrong types", () => {
    expect(() => checkSetting("nope", 1)).toThrow(SettingError);
    expect(() => checkSetting("network.internet.enabled", 1)).toThrow(SettingError);
    expect(() => checkSetting("user_display_name", "x".repeat(101))).toThrow(SettingError);
    expect(() => checkSetting("default_provider_id", null)).not.toThrow();
  });
});

describe("conversation titles", () => {
  it("use the first line without Markdown punctuation", () => {
    expect(titleFrom("This is a **real** run with `code`:\n- one")).toBe("This is a real run with code:");
    expect(titleFrom("## Plans for _winter_")).toBe("Plans for winter");
    expect(titleFrom("- a list item")).toBe("a list item");
    expect(titleFrom("**")).toBe("New conversation");
    expect(titleFrom("/tool REA_inspect_artifact {}")).toBe("/tool REA_inspect_artifact {}"); // names keep their underscores
    expect(titleFrom("__bold__ and snake_case")).toBe("bold and snake_case");
    expect(titleFrom("x".repeat(80))).toBe("x".repeat(59) + "…");
  });
});

describe("persona", () => {
  it("declares it is a simulated identity and must not invent facts", () => {
    const rules = DEFAULT_PERSONA.guardrails.join(" ");
    expect(rules).toMatch(/do not claim to be conscious/i);
    expect(rules).toMatch(/never invent facts about the user/i);
  });
});
