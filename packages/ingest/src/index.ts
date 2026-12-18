/* Document ingestion: format detection and text extraction (contracts/knowledge-spec.md §2).
   Portable TypeScript: no DOM, no Node. PDF text comes from a platform reader passed in
   (pdf.js in the browser; PDFKit on iPhone later). */

import type { DocumentFormat, Extraction, Extractor, IncomingFile } from "@fortress/core";
import { extractDocx, extractEpub, extractHtml, extractImage, extractMarkdown, extractPdf, extractTxt, type OcrReader, type PdfReader, unzipEntries } from "./formats.ts";
import { decodeText } from "./text.ts";

export { htmlToBlocks, type OcrPage, type OcrReader, pdfDate, type PdfReader, type PdfText } from "./formats.ts";
export { decodeText, decodeUtf8 } from "./text.ts";
export { createWebResearcher, MAX_PAGE_BYTES, pageBlocks, wikipediaApi, wikipediaBlocks, type WebResearcherOptions } from "./web.ts";

export const SUPPORTED_DESCRIPTION = "PDF, Word (.docx), EPUB, HTML, Markdown and plain text; images are kept for text recognition later";

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((x, i) => b[at + i] === x);
const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

function imageType(b: Uint8Array): string | null {
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47])) return "image/png";
  if (startsWith(b, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (ascii(b, 0, 4) === "GIF8") return "image/gif";
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "image/webp";
  if (startsWith(b, [0x49, 0x49, 0x2a, 0x00]) || startsWith(b, [0x4d, 0x4d, 0x00, 0x2a])) return "image/tiff";
  if (ascii(b, 4, 4) === "ftyp" && /^(heic|heix|mif1|heim|heis)$/.test(ascii(b, 8, 4))) return "image/heic";
  return null;
}

/* Formats we recognise but cannot read, with a specific explanation. */
const KNOWN_UNSUPPORTED: Record<string, string> = {
  doc: "Old Word documents (.doc) are not supported. Save it as .docx or PDF and import that.",
  rtf: "Rich Text (.rtf) is not supported yet. Save it as .docx, PDF or plain text.",
  odt: "OpenDocument text (.odt) is not supported yet. Save it as .docx or PDF.",
  pages: "Apple Pages files are not supported. Export it as PDF or .docx.",
  mobi: "Kindle (.mobi) files are not supported. Convert it to EPUB.",
  azw: "Kindle (.azw) files are not supported. Convert it to EPUB.",
  azw3: "Kindle (.azw3) files are not supported. Convert it to EPUB.",
};

export type Detected =
  | { ok: true; format: DocumentFormat; mediaType: string }
  | { ok: false; message: string };

export function detectFormat(name: string, bytes: Uint8Array): Detected {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  if (!bytes.length) return { ok: false, message: `${name} is empty.` };
  if (ascii(bytes, 0, 5) === "%PDF-") return { ok: true, format: "pdf", mediaType: "application/pdf" };
  const image = imageType(bytes);
  if (image) return { ok: true, format: "image", mediaType: image };
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    let files: Record<string, Uint8Array>;
    try {
      files = unzipEntries(bytes);
    } catch {
      return { ok: false, message: `${name} looks like a damaged zip archive and cannot be read.` };
    }
    if (files.mimetype && ascii(files.mimetype, 0, 20) === "application/epub+zip") return { ok: true, format: "epub", mediaType: "application/epub+zip" };
    if (files["word/document.xml"]) return { ok: true, format: "docx", mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
    if (KNOWN_UNSUPPORTED[ext]) return { ok: false, message: KNOWN_UNSUPPORTED[ext]! };
    return { ok: false, message: `${name} is a zip archive, not a Word document or EPUB. Supported: ${SUPPORTED_DESCRIPTION}.` };
  }
  if (KNOWN_UNSUPPORTED[ext]) return { ok: false, message: KNOWN_UNSUPPORTED[ext]! };
  if (ext === "pdf" || ext === "docx" || ext === "epub") {
    return { ok: false, message: `${name} is named .${ext} but its contents are not a valid ${ext.toUpperCase()} file.` };
  }
  const text = decodeText(bytes.subarray(0, 65536));
  if (!text) return { ok: false, message: `${name}: this file type${ext ? ` (.${ext})` : ""} is not supported. Supported: ${SUPPORTED_DESCRIPTION}.` };
  if (ext === "md" || ext === "markdown") return { ok: true, format: "markdown", mediaType: "text/markdown" };
  if (ext === "html" || ext === "htm" || ext === "xhtml" || /^\s*(<!doctype html|<html[\s>])/i.test(text.text)) return { ok: true, format: "html", mediaType: "text/html" };
  if (ext === "txt" || ext === "text" || ext === "") return { ok: true, format: "txt", mediaType: "text/plain" };
  return { ok: false, message: `${name}: .${ext} files are not supported. Supported: ${SUPPORTED_DESCRIPTION}.` };
}

export interface ExtractorOptions {
  pdf?: PdfReader;
  /* Text recognition for images and PDF pages without a text layer; without it they are kept for later. */
  ocr?: OcrReader;
}

export function createExtractor(opts: ExtractorOptions = {}): Extractor {
  return async (file: IncomingFile): Promise<Extraction> => {
    const d = detectFormat(file.name, file.bytes);
    if (!d.ok) return { kind: "unsupported", message: d.message };
    switch (d.format) {
      case "txt": return extractTxt(file.bytes);
      case "markdown": return extractMarkdown(file.bytes);
      case "html": return extractHtml(file.bytes);
      case "docx": return extractDocx(file.bytes);
      case "epub": return extractEpub(file.bytes);
      case "pdf": return extractPdf(file.bytes, opts.pdf, opts.ocr);
      case "image": return extractImage(file.bytes, d.mediaType, opts.ocr);
    }
  };
}
