/* Runs every vector in contracts/conformance against the TypeScript core.
   The Swift core will run the same files. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  assemblePrompt, BUNDLE_TABLES, buildBundle, chunkBlocks, citationLabel, composePersona, ftsQuery, passageReferences, referenceQuery, containsReference, reciprocalRankFusion, checkPolicy, classifyEndpoint, contextMemories, MemoryError, type Memory,
  type MemoryRepository, MemoryService, rankWebPassages, searchTerms, webCitation, webSourcesFooter, webUrls, parseBundle, selectProvider, sequentialIds, decideToolCall, mcpRisk, type Cadence, isoWeek, levelFor, levelXp, periodKey, type ProgressEntry, questXp, skillXp, streak,
} from "../src/index.ts";

const ROOT = join(import.meta.dirname, "../../../contracts/conformance");

/* Expand { "$pad": [prefix, fill, length] } as described in conformance/README.md. */
function expand(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(expand);
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.$pad) && Object.keys(o).length === 1) {
      const [prefix, fill, length] = o.$pad as [string, string, number];
      let s = prefix;
      while (s.length < length) s += fill;
      return s.slice(0, length);
    }
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, expand(x)]));
  }
  return v;
}

type Case = { name: string; input: any; expected: any };
const load = (folder: string): [string, Case[]][] =>
  readdirSync(join(ROOT, folder))
    .filter((f) => f.endsWith(".json"))
    .map((f) => [f, expand(JSON.parse(readFileSync(join(ROOT, folder, f), "utf8"))) as Case[]]);

const cases = (folder: string, file: string) => load(folder).find(([f]) => f === file)![1];

describe("policy/classify-endpoint", () => {
  it.each(cases("policy", "classify-endpoint.json").map((c) => [c.name, c] as const))("%s", (_n, c) => {
    expect(classifyEndpoint(c.input.url)).toBe(c.expected);
  });
});

describe("policy/check-policy", () => {
  it.each(cases("policy", "check-policy.json").map((c) => [c.name, c] as const))("%s", (_n, c) => {
    expect(checkPolicy(c.input.locality, c.input.settings)).toEqual(c.expected);
  });
});

describe("provider-selection", () => {
  it.each(cases("provider-selection", "select.json").map((c) => [c.name, c] as const))("%s", (_n, c) => {
    const providers = c.input.providers.map((p: any) => ({
      id: p.id, locality: p.locality, enabled: p.enabled, availability: p.availability, modelCount: p.models,
    }));
    expect(selectProvider(providers, c.input.settings, {
      defaultProviderId: c.input.defaultProviderId, preferredProviderId: c.input.preferredProviderId,
    })).toEqual(c.expected);
  });
});

class MemRepo implements MemoryRepository {
  rows = new Map<string, Memory>();
  constructor(private messages: string[], private documents: string[]) {}
  async getMemory(id: string) { return this.rows.get(id) ?? null; }
  async insertMemory(m: Memory) { this.rows.set(m.id, m); }
  async updateMemory(m: Memory) { this.rows.set(m.id, m); }
  async deleteMemory(id: string) { this.rows.delete(id); }
  async messageExists(id: string) { return this.messages.includes(id); }
  async documentExists(id: string) { return this.documents.includes(id); }
}

describe("memory-rules/operations", () => {
  it.each(cases("memory-rules", "operations.json").map((c) => [c.name, c] as const))("%s", async (_n, c) => {
    const repo = new MemRepo(c.input.existing.messages, c.input.existing.documents);
    const ms = Date.parse(c.input.now);
    const svc = new MemoryService(repo, { nowMs: () => ms }, sequentialIds(Array.from({ length: 20 }, (_, i) => `mem-${i}`)));
    const created: string[] = [];
    for (let i = 0; i < c.input.steps.length; i++) {
      const { op, args } = c.input.steps[i];
      const expected = c.expected[i];
      const id = args.ref !== undefined ? created[args.ref] : undefined;
      const run = (): Promise<Memory | void> => {
        switch (op) {
          case "addStated": return svc.addStated(args.content, args.category);
          case "proposeInferred": return svc.proposeInferred(args.content, args.source, args.confidence);
          case "addImported": return svc.addImported(args.content, args.documentId);
          case "addUnverified": return svc.addUnverified(args.content, args.source);
          case "confirm": return svc.confirm(id!);
          case "reject": return svc.reject(id!);
          case "archive": return svc.archive(id!);
          case "restore": return svc.restore(id!);
          case "edit": return svc.edit(id!, args.content);
          case "forget": return svc.forget(id!);
          default: throw new Error("unknown op " + op);
        }
      };
      try {
        const result = await run();
        expect(expected.ok, `step ${i} should have failed with ${expected.error}`).toBe(true);
        if (result) {
          created[i] = result.id;
          if (expected.memory) expect(result).toMatchObject(expected.memory);
        }
      } catch (e) {
        if (!(e instanceof MemoryError)) throw e;
        expect(expected, `step ${i}`).toEqual({ ok: false, error: e.code });
      }
    }
  });
});

describe("memory-rules/context-memories", () => {
  it.each(cases("memory-rules", "context-memories.json").map((c) => [c.name, c] as const))("%s", (_n, c) => {
    expect(contextMemories(c.input.memories).map((m: any) => m.id)).toEqual(c.expected);
  });
  it.each(cases("memory-rules", "context-memories-scopes.json").map((c) => [c.name, c] as const))("scopes: %s", (_n, c) => {
    expect(contextMemories(c.input.memories, c.input.context).map((m: any) => m.id)).toEqual(c.expected);
  });
});

describe("personality/compose", () => {
  it.each(cases("personality", "compose.json").map((c) => [c.name, c] as const))("%s", (_n, c) => {
    const r = composePersona(c.input.core, c.input.agent, c.input.domain);
    expect({ system_prompt: r.system_prompt, agentInstructions: r.agentInstructions, guardrails: r.guardrails }).toEqual(c.expected);
  });
});

describe("knowledge", () => {
  it.each(cases("knowledge", "chunk.json").map((c) => [c.name, c] as const))("chunk: %s", (_n, c) => {
    expect(chunkBlocks(c.input.blocks, { maxChars: c.input.maxChars, overlapChars: c.input.overlapChars })).toEqual(c.expected);
  });
  it.each(cases("knowledge", "fts-query.json").map((c) => [c.name, c] as const))("fts-query: %s", (_n, c) => {
    expect(ftsQuery(c.input)).toBe(c.expected);
  });
  it.each(cases("knowledge", "passage-references.json").map((c) => [c.name, c] as const))("passage-references: %s", (_n, c) => {
    const refs = passageReferences(c.input);
    expect(refs).toEqual(c.expected.references);
    expect(referenceQuery(refs)).toBe(c.expected.query);
  });
  it.each(cases("knowledge", "reference-match.json").map((c) => [c.name, c] as const))("reference-match: %s", (_n, c) => {
    expect(passageReferences(c.input.query).some((r) => containsReference(r, c.input.text))).toBe(c.expected);
  });
  it.each(cases("web", "urls.json").map((c) => [c.name, c] as const))("web urls: %s", (_n, c) => {
    expect(webUrls(c.input)).toEqual(c.expected);
  });
  it.each(cases("web", "search-terms.json").map((c) => [c.name, c] as const))("web search-terms: %s", (_n, c) => {
    expect(searchTerms(c.input)).toBe(c.expected);
  });
  it.each(cases("web", "rank.json").map((c) => [c.name, c] as const))("web rank: %s", (_n, c) => {
    const got = rankWebPassages(c.input.question, c.input.candidates, c.input.limit, c.input.perSource);
    expect(got.map((p) => c.input.candidates.indexOf(p))).toEqual(c.expected);
  });
  it.each(cases("web", "citation.json").map((c) => [c.name, c] as const))("web citation: %s", (_n, c) => {
    expect(webCitation(c.input)).toBe(c.expected);
  });
  it.each(cases("web", "footer.json").map((c) => [c.name, c] as const))("web footer: %s", (_n, c) => {
    expect(webSourcesFooter(c.input)).toBe(c.expected);
  });
  it.each(cases("knowledge", "rrf.json").map((c) => [c.name, c] as const))("rrf: %s", (_n, c) => {
    const r = reciprocalRankFusion(c.input);
    expect(r.map((f) => f.id)).toEqual(c.expected.map((e: [string, number]) => e[0]));
    r.forEach((f, i) => expect(f.score).toBeCloseTo(c.expected[i][1], 6));
  });
  it.each(cases("knowledge", "citation.json").map((c) => [c.name, c] as const))("citation: %s", (_n, c) => {
    expect(citationLabel(c.input)).toBe(c.expected);
  });
});

describe("prompt-assembly", () => {
  it.each(cases("prompt-assembly", "assemble.json").map((c) => [c.name, c] as const))("%s", (_n, c) => {
    const r = assemblePrompt(c.input);
    expect(r.ok).toBe(c.expected.ok);
    if (!r.ok) return expect(r.reason).toBe(c.expected.reason);
    if (c.expected.messages) expect(r.messages).toEqual(c.expected.messages);
    if (c.expected.report) expect(r.report).toEqual(c.expected.report);
    if (c.expected.messageCount) expect(r.messages).toHaveLength(c.expected.messageCount);
    if (c.expected.keptHistoryFirst) expect(r.messages[1]!.content).toBe(c.expected.keptHistoryFirst);
    if (c.expected.memoriesIncluded !== undefined) {
      expect((r.messages[0]!.content.match(/\(stated by user\)/g) ?? []).length).toBe(c.expected.memoriesIncluded);
    }
  });
});

describe("tools/decide (tools-spec §3)", () => {
  for (const c of cases("tools", "decide.json")) {
    it(c.name, () => {
      expect(decideToolCall({ risk: c.input.risk, origin: c.input.origin }, c.input.stored ?? undefined, c.input.tainted)).toEqual(c.expected);
    });
  }
});

describe("tools/mcp-risk (tools-spec §2)", () => {
  for (const c of cases("tools", "mcp-risk.json")) {
    it(c.name, () => {
      expect(mcpRisk({ name: "t", ...(c.input.annotations ? { annotations: c.input.annotations } : {}) }, c.input.user)).toBe(c.expected);
    });
  }
});

describe("export-import/parse-bundle", () => {
  const toFiles = (files: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(files).map(([name, v]) => [
      name,
      typeof v === "string" ? v : name.startsWith("originals/") ? new Uint8Array((v as { $bytes: number[] }).$bytes) : name.endsWith(".jsonl") ? (v as unknown[]).map((r) => JSON.stringify(r)).join("\n") : JSON.stringify(v),
    ]));
  it.each(cases("export-import", "parse-bundle.json").map((c) => [c.name, c] as const))("%s", (_n, c) => {
    const r = parseBundle(toFiles(c.input.files));
    if (!c.expected.ok) {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatchObject(c.expected.error);
      return;
    }
    expect(r.ok, JSON.stringify(!r.ok && r.error)).toBe(true);
    if (!r.ok) return;
    expect(Object.fromEntries(BUNDLE_TABLES.map((t) => [t, r.data[t].length]))).toEqual(c.expected.counts);
    if (c.expected.originals) expect(Object.keys(r.data.originals)).toEqual(c.expected.originals);
    if (c.expected.memoryScopes) expect(r.data.memories.map((m) => m.scope)).toEqual(c.expected.memoryScopes);
    expect(r.data.provider_configs.map((p) => p.enabled)).toEqual(c.expected.providerConfigsEnabled);
  });

  it("build → parse round-trips the valid vector exactly (except forced-disabled providers)", () => {
    const valid = cases("export-import", "parse-bundle.json")[0]!;
    const first = parseBundle(toFiles(valid.input.files));
    if (!first.ok) throw new Error("vector invalid");
    const rebuilt = parseBundle(buildBundle(first.data, "0.3.0", "2026-12-13T10:00:00.000Z"));
    expect(rebuilt.ok && rebuilt.data).toEqual(first.data);
  });
});

describe("progression/formulas (progression-spec §3, §4)", () => {
  const file = JSON.parse(readFileSync(join(ROOT, "progression/formulas.json"), "utf8")) as { name: string; fn: string; cases: [unknown, unknown][] }[];
  const entry = (i: number, [kind, xp, review, day]: [string, number, string, string]) => ({
    id: `e${i}`, track_id: "t", skill_id: "s", quest_id: kind === "completion" ? "q" : null, kind, note: "", xp, level: null, period: null,
    review_status: review, origin: "user_stated", conversation_id: null, message_id: null, created_at: `${day}T10:00:00.000Z`, updated_at: `${day}T10:00:00.000Z`, reviewed_at: null,
  }) as ProgressEntry;
  for (const v of file) {
    it.each(v.cases.map((c, i) => [i, c] as const))(`${v.name} (%i)`, (_i, [input, expected]) => {
      if (v.fn === "questXp") expect(questXp(input as number)).toBe(expected);
      else if (v.fn === "levelXp") expect(levelXp(input as number)).toBe(expected);
      else if (v.fn === "levelFor") expect(levelFor(input as number)).toBe(expected);
      else if (v.fn === "isoWeek") expect(isoWeek(input as string)).toBe(expected);
      else if (v.fn === "periodKey") expect(periodKey(...(input as [Cadence, string]))).toBe(expected);
      else if (v.fn === "streak") {
        const s = input as { cadence: Cadence; done: string[]; today: string };
        const entries = s.done.map((period, i) => ({ ...entry(i, ["completion", 10, "confirmed", "2026-12-01"]), period }));
        expect(streak({ id: "q", cadence: s.cadence }, entries, s.today)).toBe(expected);
      } else if (v.fn === "skillXp") {
        expect(skillXp("s", (input as [string, number, string, string][]).map((e, i) => entry(i, e)))).toBe(expected);
      } else throw new Error(`unknown function ${v.fn}`);
    });
  }
});
