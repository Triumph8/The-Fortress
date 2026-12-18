/* What this copy of the app is running on, shown in Settings → This build: the JavaScript engine,
   which UTF-8 decoder streamed replies use, the SQLite version, and whether full-text search
   (FTS5, which the library's keyword index needs) works in it, and what iOS says about Apple's
   on-device model, and whether PDF text and text recognition (the documents module) are present
   with the recognition languages iOS offers, and which sentence embeddings iOS has for semantic search. Read from the live database and the system, so it is a real check on the
   device, not a description of what should be there. */
import type { FoundationModelsBridge, FoundationModelsStatus, MlxBridge, MlxStatus } from "@fortress/providers";
import type { SqlDriver } from "@fortress/storage";
import type { Documents, DocumentsStatus } from "./documents.ts";
import type { ContextualLanguage, EmbeddingLanguage, OnDeviceEmbeddings } from "./embeddings.ts";

export interface BuildInfo {
  engine: string;
  textDecoding: "engine" | "app" | null;
  sqlite: string;
  fts5: boolean;
  /* null: the native module is not in this build. */
  appleModel: FoundationModelsStatus | { availability: "error"; reason: string } | null;
  /* null: the documents module is not in this build. */
  documents: DocumentsStatus | { error: string } | null;
  /* null: the embeddings module is not in this build. */
  embeddings: EmbeddingLanguage[] | { error: string } | null;
  /* Apple's contextual embedding (D20); null when the module is not in this build. */
  contextual: ContextualLanguage[] | { error: string } | null;
  /* null: the MLX module is not in this build. */
  mlx: MlxStatus | { availability: "error"; reason: string } | null;
  /* null: the images module is not in this build (D23). Optional: older callers leave it out. */
  images?: MlxStatus | { availability: "error"; reason: string } | null;
}

export async function readBuildInfo(
  driver: SqlDriver, textDecoding: BuildInfo["textDecoding"], foundationModels: FoundationModelsBridge | null = null,
  documents: Pick<Documents, "status"> | null = null,
  embeddings: (Pick<OnDeviceEmbeddings, "languages"> & Partial<Pick<OnDeviceEmbeddings, "contextualLanguages">>) | null = null,
  mlx: Pick<MlxBridge, "status"> | null = null,
  images: Pick<MlxBridge, "status"> | null = null,
): Promise<BuildInfo> {
  const engine = "HermesInternal" in globalThis ? "Hermes" : "not Hermes";
  const [row] = await driver.query("SELECT sqlite_version() AS v");
  let fts5 = false;
  try {
    // The schema's keyword index is an FTS5 table; reading it fails if FTS5 is missing.
    await driver.query("SELECT count(*) AS n FROM chunks_fts");
    fts5 = true;
  } catch { /* fts5 stays false */ }
  let appleModel: BuildInfo["appleModel"] = null;
  if (foundationModels) {
    appleModel = await foundationModels.status().catch((e: unknown) => ({ availability: "error" as const, reason: e instanceof Error ? e.message : String(e) }));
  }
  let docs: BuildInfo["documents"] = null;
  if (documents) docs = await documents.status().catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }));
  let langs: BuildInfo["embeddings"] = null;
  if (embeddings) langs = await embeddings.languages().catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }));
  let contextual: BuildInfo["contextual"] = null;
  if (embeddings?.contextualLanguages) contextual = await embeddings.contextualLanguages().catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }));
  let mlxStatus: BuildInfo["mlx"] = null;
  if (mlx) mlxStatus = await mlx.status().catch((e: unknown) => ({ availability: "error" as const, reason: e instanceof Error ? e.message : String(e) }));
  let imagesStatus: BuildInfo["images"] = null;
  if (images) imagesStatus = await images.status().catch((e: unknown) => ({ availability: "error" as const, reason: e instanceof Error ? e.message : String(e) }));
  return { engine, textDecoding, sqlite: String(row?.v ?? "unknown"), fts5, appleModel, documents: docs, embeddings: langs, contextual, mlx: mlxStatus, images: imagesStatus };
}
