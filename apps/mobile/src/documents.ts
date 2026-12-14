/* The bridge to the documents module (modules/fortress-documents: Swift, PDFKit and Vision), seen
   through the shared ingest code's PdfReader and OcrReader. Everything runs on the iPhone. Returns
   null when the module is not in this build (tests, Expo Go): PDFs and images are then kept and
   marked for indexing later, as before. */

import type { OcrPage, OcrReader, PdfReader } from "@fortress/ingest";
import { requireOptionalNativeModule } from "expo";

type Refusal = { ok: false; code: string; message: string };
type NativePdf = { ok: true; pages: string[]; title?: string; author?: string; modified?: string } | Refusal;
type NativeOcr = { ok: true; pages: OcrPage[] } | Refusal;

export interface DocumentsStatus {
  pdf: boolean;
  ocr: boolean;
  languages: string[];
}

export interface DocumentsNative {
  status(): Promise<DocumentsStatus>;
  readPdf(data: Uint8Array): Promise<NativePdf>;
  recognizeText(data: Uint8Array, kind: "image" | "pdf", pages: number[]): Promise<NativeOcr>;
}

export interface Documents {
  pdf: PdfReader;
  ocr: OcrReader;
  status: () => Promise<DocumentsStatus>;
}

export const DOCUMENTS_MODULE_NAME = "FortressDocuments";

export function nativeDocuments(
  load: () => DocumentsNative | null = () => requireOptionalNativeModule<DocumentsNative>(DOCUMENTS_MODULE_NAME),
): Documents | null {
  const mod = load();
  return mod ? documentsOver(mod) : null;
}

/* Exported for tests, which pass a scripted module. */
export function documentsOver(mod: DocumentsNative): Documents {
  const refuse = (r: Refusal): never => {
    // The ingest code recognises a protected PDF by this name.
    throw Object.assign(new Error(r.message), { name: r.code === "password" ? "PasswordException" : "DocumentError", code: r.code });
  };
  return {
    status: () => mod.status(),
    async pdf(bytes) {
      const r = await mod.readPdf(bytes);
      if (!r.ok) return refuse(r);
      return { pages: r.pages, title: r.title ?? null, author: r.author ?? null, modified: r.modified ?? null };
    },
    async ocr(bytes, target) {
      const r = await mod.recognizeText(bytes, target.kind, target.kind === "pdf" ? target.pages : []);
      if (!r.ok) return refuse(r);
      return r.pages.map((p) => ({ page: p.page, text: p.text, confidence: Math.max(0, Math.min(1, p.confidence)) }));
    },
  };
}
