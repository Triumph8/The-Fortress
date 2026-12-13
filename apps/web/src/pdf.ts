/* PDF text for the library, using pdf.js. Loaded only when a PDF is imported, and run in
   pdf.js's own worker. Text extraction only: nothing is rendered and no fonts are fetched. */

import type { PdfReader } from "@fortress/ingest";

export const readPdf: PdfReader = async (bytes) => {
  const [pdfjs, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: bytes.slice(), disableFontFace: true, verbosity: 0, isOffscreenCanvasSupported: false });
  const doc = await task.promise;
  try {
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const content = await (await doc.getPage(i)).getTextContent();
      pages.push(content.items.map((x) => ("str" in x ? x.str + (x.hasEOL ? "\n" : " ") : "")).join(""));
    }
    const info = (await doc.getMetadata()).info as Record<string, unknown>;
    const s = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
    return { pages, title: s(info.Title), author: s(info.Author), modified: s(info.ModDate) };
  } finally {
    await task.destroy();
  }
};
