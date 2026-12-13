/* Memory rules (contracts/memory-spec.md). Nothing here creates memories on its own. */

import type { IdGenerator } from "./ids.ts";
import type { Clock, Memory, MemoryOrigin, MemoryScope } from "./types.ts";
import { isoFromMs } from "./types.ts";

export type MemoryErrorCode =
  | "empty-content"
  | "source-required"
  | "source-not-found"
  | "invalid-confidence"
  | "not-pending"
  | "not-found"
  | "invalid-scope";

export class MemoryError extends Error {
  constructor(readonly code: MemoryErrorCode) {
    super(code);
    this.name = "MemoryError";
  }
}

/* The storage the rules need; FortressStore satisfies it. */
export interface MemoryRepository {
  getMemory(id: string): Promise<Memory | null>;
  insertMemory(m: Memory): Promise<void>;
  updateMemory(m: Memory): Promise<void>;
  deleteMemory(id: string): Promise<void>;
  messageExists(id: string): Promise<boolean>;
  documentExists(id: string): Promise<boolean>;
}

/* Where a memory applies (memory-spec § Scopes). */
export interface MemoryPlacement {
  scope: MemoryScope;
  conversationId?: string | null;
  agentId?: string | null;
  project?: string;
}

export interface MemorySource {
  messageId?: string;
  documentId?: string;
}

export class MemoryService {
  constructor(
    private readonly repo: MemoryRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  private now() {
    return isoFromMs(this.clock.nowMs());
  }

  private clean(content: string): string {
    const c = content.trim();
    if (!c) throw new MemoryError("empty-content");
    return c;
  }

  private async create(fields: Partial<Memory> & Pick<Memory, "content" | "origin" | "review_status">): Promise<Memory> {
    const now = this.now();
    const m: Memory = {
      id: this.ids.next(),
      category: "",
      status: "active",
      confidence: null,
      source_message_id: null,
      source_document_id: null,
      created_at: now,
      updated_at: now,
      reviewed_at: null,
      scope: "long_term",
      conversation_id: null,
      agent_id: null,
      project: "",
      ...fields,
    };
    await this.repo.insertMemory(m);
    return m;
  }

  private async checkSource(source: MemorySource | undefined, required: boolean) {
    if (!source || (!source.messageId && !source.documentId)) {
      if (required) throw new MemoryError("source-required");
      return;
    }
    if (source.messageId && !(await this.repo.messageExists(source.messageId))) throw new MemoryError("source-not-found");
    if (source.documentId && !(await this.repo.documentExists(source.documentId))) throw new MemoryError("source-not-found");
  }

  async addStated(content: string, category = "", placement?: MemoryPlacement): Promise<Memory> {
    const c = this.clean(content);
    return this.create({
      content: c, category: category.trim(), origin: "user_stated", review_status: "confirmed", reviewed_at: this.now(),
      ...(placement ? placementFields(placement) : {}),
    });
  }

  /* Move a memory to another scope (e.g. promote working memory to long-term). */
  async place(id: string, placement: MemoryPlacement) {
    return this.save(await this.load(id), placementFields(placement));
  }

  async proposeInferred(content: string, source: MemorySource, confidence?: number | null): Promise<Memory> {
    const c = this.clean(content);
    await this.checkSource(source, true);
    if (confidence !== undefined && confidence !== null && !(confidence >= 0 && confidence <= 1)) {
      throw new MemoryError("invalid-confidence");
    }
    return this.create({
      content: c,
      origin: "inferred",
      review_status: "pending",
      confidence: confidence ?? null,
      source_message_id: source.messageId ?? null,
      source_document_id: source.documentId ?? null,
    });
  }

  async addImported(content: string, documentId: string): Promise<Memory> {
    const c = this.clean(content);
    await this.checkSource({ documentId }, true);
    return this.create({ content: c, origin: "imported", review_status: "confirmed", source_document_id: documentId, reviewed_at: this.now() });
  }

  async addUnverified(content: string, source?: MemorySource): Promise<Memory> {
    const c = this.clean(content);
    await this.checkSource(source, false);
    return this.create({
      content: c,
      origin: "unverified",
      review_status: "pending",
      source_message_id: source?.messageId ?? null,
      source_document_id: source?.documentId ?? null,
    });
  }

  private async load(id: string): Promise<Memory> {
    const m = await this.repo.getMemory(id);
    if (!m) throw new MemoryError("not-found");
    return m;
  }

  private async save(m: Memory, changes: Partial<Memory>): Promise<Memory> {
    const next = { ...m, ...changes, updated_at: this.now() };
    await this.repo.updateMemory(next);
    return next;
  }

  async confirm(id: string) {
    const m = await this.load(id);
    if (m.review_status !== "pending") throw new MemoryError("not-pending");
    return this.save(m, { review_status: "confirmed", reviewed_at: this.now() });
  }

  async reject(id: string) {
    const m = await this.load(id);
    if (m.review_status !== "pending") throw new MemoryError("not-pending");
    return this.save(m, { review_status: "rejected", reviewed_at: this.now() });
  }

  async archive(id: string) {
    return this.save(await this.load(id), { status: "archived" });
  }

  async restore(id: string) {
    return this.save(await this.load(id), { status: "active" });
  }

  async edit(id: string, content: string) {
    const m = await this.load(id);
    const c = this.clean(content);
    const becomesStated = m.origin === "inferred" || m.origin === "unverified";
    return this.save(m, becomesStated
      ? { content: c, origin: "user_stated", review_status: "confirmed", reviewed_at: this.now() }
      : { content: c });
  }

  async forget(id: string) {
    await this.load(id);
    await this.repo.deleteMemory(id);
  }
}

/* The fields a scope needs; anything else is cleared so a memory has one clear place. */
export function placementFields(p: MemoryPlacement): Pick<Memory, "scope" | "conversation_id" | "agent_id" | "project"> {
  const base = { scope: p.scope, conversation_id: null, agent_id: null, project: "" };
  switch (p.scope) {
    case "long_term":
    case "preference":
      return base;
    case "working":
      if (!p.conversationId) throw new MemoryError("invalid-scope");
      return { ...base, conversation_id: p.conversationId };
    case "agent":
      if (!p.agentId) throw new MemoryError("invalid-scope");
      return { ...base, agent_id: p.agentId };
    case "project": {
      const project = (p.project ?? "").trim();
      if (!project) throw new MemoryError("invalid-scope");
      return { ...base, project };
    }
    default:
      throw new MemoryError("invalid-scope");
  }
}

export interface MemoryContext {
  conversationId?: string | null;
  agentId?: string | null;
  project?: string | null;
}

type ScopedFields = Partial<Pick<Memory, "scope" | "conversation_id" | "agent_id" | "project">>;

/* Does a memory belong in this context? A missing scope (bundle v1) is long-term. */
export function inScope(m: ScopedFields, ctx: MemoryContext): boolean {
  switch (m.scope ?? "long_term") {
    case "long_term":
    case "preference":
      return true;
    case "working":
      return !!ctx.conversationId && m.conversation_id === ctx.conversationId;
    case "agent":
      return !!ctx.agentId && m.agent_id === ctx.agentId;
    case "project":
      return !!ctx.project && !!m.project && m.project === ctx.project;
    default:
      return false;
  }
}

const ORIGIN_ORDER: Record<MemoryOrigin, number> = { user_stated: 0, imported: 1, inferred: 2, unverified: 3 };

/* Which memories reach the model, in which order. */
export function contextMemories<T extends Pick<Memory, "id" | "origin" | "review_status" | "status" | "updated_at"> & ScopedFields>(
  all: T[],
  context: MemoryContext = {},
): T[] {
  return all
    .filter((m) => m.status === "active" && m.review_status === "confirmed" && m.origin !== "unverified" && inScope(m, context))
    .sort((a, b) =>
      ORIGIN_ORDER[a.origin] - ORIGIN_ORDER[b.origin] ||
      (a.updated_at > b.updated_at ? -1 : a.updated_at < b.updated_at ? 1 : 0) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
}

export const MEMORY_LABEL: Record<MemoryOrigin, string> = {
  user_stated: "stated by user",
  imported: "from imported material",
  inferred: "inferred, confirmed by user",
  unverified: "unverified",
};
