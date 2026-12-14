/* Structured output (contracts/provider-spec.md §5): the small JSON Schema subset a caller may
   ask a provider to fill, the check that a schema stays inside it, and the check of a reply
   against it. The subset is what Apple's guided generation can express, so a schema that passes
   here means the same thing on every provider that supports structured output. */

import { type Schema, validate } from "./schema.ts";

export type ResponseSchema =
  | { type: "object"; properties: Record<string, ResponseSchema>; required?: string[]; description?: string }
  | { type: "string"; enum?: string[]; description?: string }
  | { type: "integer" | "number"; minimum?: number; maximum?: number; description?: string }
  | { type: "boolean"; description?: string }
  | { type: "array"; items: ResponseSchema; minItems?: number; maxItems?: number; description?: string };

const KEYWORDS: Record<string, string[]> = {
  object: ["type", "description", "properties", "required"],
  string: ["type", "description", "enum"],
  integer: ["type", "description", "minimum", "maximum"],
  number: ["type", "description", "minimum", "maximum"],
  boolean: ["type", "description"],
  array: ["type", "description", "items", "minItems", "maxItems"],
};

export const RESPONSE_SCHEMA_MAX_DEPTH = 6;
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0;

/* Returns the first reason the schema is outside the subset, or null. The root must be an object. */
export function checkResponseSchema(schema: unknown): string | null {
  if (!isRecord(schema) || schema.type !== "object") return "$: the top level must be an object schema";
  return check(schema, "$", 1);
}

function check(s: unknown, path: string, depth: number): string | null {
  if (depth > RESPONSE_SCHEMA_MAX_DEPTH) return `${path}: nested more than ${RESPONSE_SCHEMA_MAX_DEPTH} levels`;
  if (!isRecord(s)) return `${path}: must be a schema object`;
  const allowed = typeof s.type === "string" ? KEYWORDS[s.type] : undefined;
  if (!allowed) return `${path}: type must be one of ${Object.keys(KEYWORDS).join(", ")}`;
  const extra = Object.keys(s).find((k) => !allowed.includes(k));
  if (extra) return `${path}: "${extra}" is not supported for ${s.type}`;
  if (s.description !== undefined && typeof s.description !== "string") return `${path}: description must be text`;

  if (s.type === "object") {
    if (!isRecord(s.properties) || Object.keys(s.properties).length === 0) return `${path}: an object needs at least one property`;
    for (const [name, sub] of Object.entries(s.properties)) {
      if (!NAME.test(name)) return `${path}: property name "${name}" must be letters, digits or _ (not starting with a digit)`;
      const p = check(sub, `${path}.${name}`, depth + 1);
      if (p) return p;
    }
    if (s.required !== undefined) {
      if (!Array.isArray(s.required)) return `${path}: required must be a list`;
      const missing = s.required.find((r) => typeof r !== "string" || !(r in (s.properties as object)));
      if (missing !== undefined) return `${path}: required names "${String(missing)}", which is not a property`;
    }
  } else if (s.type === "string" && s.enum !== undefined) {
    if (!Array.isArray(s.enum) || s.enum.length === 0 || s.enum.some((e) => typeof e !== "string")) return `${path}: enum must be a non-empty list of text`;
    if (new Set(s.enum).size !== s.enum.length) return `${path}: enum has duplicates`;
  } else if (s.type === "integer" || s.type === "number") {
    for (const k of ["minimum", "maximum"] as const) {
      const v = s[k];
      if (v === undefined) continue;
      if (typeof v !== "number" || !Number.isFinite(v)) return `${path}: ${k} must be a number`;
      if (s.type === "integer" && !Number.isInteger(v)) return `${path}: ${k} must be a whole number for an integer`;
    }
    if (typeof s.minimum === "number" && typeof s.maximum === "number" && s.minimum > s.maximum) return `${path}: minimum is above maximum`;
  } else if (s.type === "array") {
    for (const k of ["minItems", "maxItems"] as const) if (s[k] !== undefined && !isCount(s[k])) return `${path}: ${k} must be a whole number of 0 or more`;
    if (typeof s.minItems === "number" && typeof s.maxItems === "number" && s.minItems > s.maxItems) return `${path}: minItems is above maxItems`;
    return check(s.items, `${path}[]`, depth + 1);
  }
  return null;
}

/* Checks a provider's reply against the schema. Optional properties the model filled with null
   are removed first (some providers state "no value" explicitly). Returns the cleaned value. */
export function checkStructuredValue(schema: ResponseSchema, value: unknown): { ok: true; value: unknown } | { ok: false; problem: string } {
  const cleaned = dropNullOptionals(schema, value);
  const problem = validate(strict(schema), cleaned);
  return problem ? { ok: false, problem } : { ok: true, value: cleaned };
}

function strict(s: ResponseSchema): Schema {
  if (s.type === "object") {
    return {
      type: "object", required: s.required ?? [], additionalProperties: false,
      properties: Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, strict(v)])),
    };
  }
  if (s.type === "array") return { ...s, items: strict(s.items) };
  return { ...s };
}

function dropNullOptionals(s: ResponseSchema, v: unknown): unknown {
  if (s.type === "array" && Array.isArray(v)) return v.map((x) => dropNullOptionals(s.items, x));
  if (s.type !== "object" || !isRecord(v)) return v;
  const required = new Set(s.required ?? []);
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (x === null && !required.has(k)) continue;
    const sub = s.properties[k];
    out[k] = sub ? dropNullOptionals(sub, x) : x;
  }
  return out;
}
