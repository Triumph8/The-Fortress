/* Structured output's JSON Schema subset (provider-spec §5). */
import { describe, expect, it } from "vitest";
import { checkResponseSchema, checkStructuredValue, type ResponseSchema } from "../src/index.ts";

const ok: ResponseSchema = {
  type: "object",
  description: "A room",
  properties: {
    name: { type: "string", description: "Short" },
    mood: { type: "string", enum: ["calm", "bright"] },
    rating: { type: "integer", minimum: 1, maximum: 5 },
    weight: { type: "number", minimum: 0.5 },
    open: { type: "boolean" },
    tags: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 3 },
    owner: { type: "object", properties: { first: { type: "string" } }, required: ["first"] },
  },
  required: ["name", "rating"],
};

describe("checkResponseSchema", () => {
  it("accepts every supported keyword", () => expect(checkResponseSchema(ok)).toBeNull());

  it.each([
    [{ type: "string" }, "$: the top level must be an object schema"],
    [{ type: "object", properties: {} }, "$: an object needs at least one property"],
    [{ type: "object", properties: { a: { type: "string", format: "date" } } }, "$.a: \"format\" is not supported for string"],
    [{ type: "object", properties: { a: { type: "null" } } }, "$.a: type must be one of object, string, integer, number, boolean, array"],
    [{ type: "object", properties: { "1a": { type: "string" } } }, "$: property name \"1a\" must be letters, digits or _ (not starting with a digit)"],
    [{ type: "object", properties: { a: { type: "string" } }, required: ["b"] }, "$: required names \"b\", which is not a property"],
    [{ type: "object", properties: { a: { type: "string", enum: [] } } }, "$.a: enum must be a non-empty list of text"],
    [{ type: "object", properties: { a: { type: "string", enum: ["x", "x"] } } }, "$.a: enum has duplicates"],
    [{ type: "object", properties: { a: { type: "integer", minimum: 1.5 } } }, "$.a: minimum must be a whole number for an integer"],
    [{ type: "object", properties: { a: { type: "number", minimum: 3, maximum: 2 } } }, "$.a: minimum is above maximum"],
    [{ type: "object", properties: { a: { type: "array", items: { type: "string" }, minItems: -1 } } }, "$.a: minItems must be a whole number of 0 or more"],
    [{ type: "object", properties: { a: { type: "array" } } }, "$.a[]: must be a schema object"],
    [{ type: "object", additionalProperties: false, properties: { a: { type: "string" } } }, "$: \"additionalProperties\" is not supported for object"],
  ])("rejects %j", (schema, problem) => expect(checkResponseSchema(schema)).toBe(problem));

  it("limits nesting depth", () => {
    let s: ResponseSchema = { type: "string" };
    for (let i = 0; i < 6; i++) s = { type: "object", properties: { a: s } };
    expect(checkResponseSchema(s)).toMatch(/nested more than 6 levels/);
  });
});

describe("checkStructuredValue", () => {
  const value = { name: "Hall", rating: 3, weight: 1.5, open: false, tags: ["ice"], mood: "calm", owner: { first: "A" } };

  it("accepts a matching value", () => expect(checkStructuredValue(ok, value)).toEqual({ ok: true, value }));

  it("drops optional properties given as null, but not required ones", () => {
    expect(checkStructuredValue(ok, { name: "Hall", rating: 3, mood: null })).toEqual({ ok: true, value: { name: "Hall", rating: 3 } });
    expect(checkStructuredValue(ok, { name: null, rating: 3 })).toEqual({ ok: false, problem: "$.name: expected string, got null" });
  });

  it.each([
    [{ ...value, extra: 1 }, "$: unexpected field \"extra\""],
    [{ ...value, rating: 9 }, "$.rating: above maximum 5"],
    [{ ...value, rating: 2.5 }, "$.rating: expected integer, got number"],
    [{ ...value, tags: [] }, "$.tags: fewer than 1 items"],
    [{ ...value, tags: ["a", "b", "c", "d"] }, "$.tags: more than 3 items"],
    [{ ...value, mood: "grim" }, "$.mood: must be one of \"calm\", \"bright\""],
    [{ ...value, owner: {} }, "$.owner: missing \"first\""],
    [{ rating: 3 }, "$: missing \"name\""],
  ])("rejects %j", (v, problem) => expect(checkStructuredValue(ok, v)).toEqual({ ok: false, problem }));
});
