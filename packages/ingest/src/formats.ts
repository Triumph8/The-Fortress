/* Extractors per format (contracts/knowledge-spec.md §2). Each returns text blocks with
   page numbers and headings, detected metadata, problems and a confidence. Nothing is
   dropped silently: what could not be read is listed as a problem. */

import type { Extraction, Problem, TextBlock } from "@fortress/core";
import { unzipSync } from "fflate";
import { attr, decodeEntities, decodeText, decodeUtf8, firstElementText, isoDate } from "./text.ts";

type Extracted = Extraction & { kind: "extracted" };
const extracted = (e: Omit<Extracted, "kind" | "needsOcr"> & { needsOcr?: boolean }): Extracted => ({ kind: "extracted", needsOcr: false, ...e });

/* ------------------------------------------------------------ plain text */

export function extractTxt(bytes: Uint8Array): Extraction {
  const d = decodeText(bytes);
  if (!d) return { kind: "failed", format: "txt", mediaType: "text/plain", message: "This file does not contain readable text." };
  const problems: Problem[] = d.encoding === "utf-8" ? [] : [{ level: "warning", message: "The file is not UTF-8; it was read as Windows-1252. Some characters may be wrong." }];
  return extracted({
    format: "txt", mediaType: "text/plain", title: null, author: null, sourceUpdatedAt: null, pageCount: null,
    blocks: [{ text: d.text.replace(/\r\n?/g, "\n"), page: null, heading: "" }], problems, confidence: d.encoding === "utf-8" ? 1 : 0.8,
  });
}

/* ------------------------------------------------------------ Markdown */

export function extractMarkdown(bytes: Uint8Array): Extraction {
  const d = decodeText(bytes);
  if (!d) return { kind: "failed", format: "markdown", mediaType: "text/markdown", message: "This file does not contain readable text." };
  let text = d.text.replace(/\r\n?/g, "\n");
  let title: string | null = null;
  let author: string | null = null;
  let date: string | null = null;
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (fm) {
    text = text.slice(fm[0].length);
    for (const line of fm[1]!.split("\n")) {
      const m = /^(\w+)\s*:\s*(.*)$/.exec(line);
      if (!m) continue;
      const v = m[2]!.trim().replace(/^["']|["']$/g, "");
      const k = m[1]!.toLowerCase();
      if (k === "title") title = v || null;
      if (k === "author") author = v || null;
      if (k === "date" || k === "updated") date = isoDate(v) ?? date;
    }
  }
  const blocks: TextBlock[] = [];
  let heading = "";
  let buf: string[] = [];
  let inFence = false;
  const flush = () => {
    if (buf.join("").trim()) blocks.push({ text: buf.join("\n"), page: null, heading });
    buf = [];
  };
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const h = inFence ? null : /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) {
      flush();
      heading = h[2]!;
      if (!title && h[1] === "#") title = heading;
      continue;
    }
    buf.push(line);
  }
  flush();
  const problems: Problem[] = d.encoding === "utf-8" ? [] : [{ level: "warning", message: "The file is not UTF-8; it was read as Windows-1252." }];
  return extracted({
    format: "markdown", mediaType: "text/markdown", title, author, sourceUpdatedAt: date, pageCount: null, blocks, problems,
    confidence: d.encoding === "utf-8" ? 1 : 0.8,
  });
}

/* ------------------------------------------------------------ HTML / XHTML */

const BLOCK_TAGS = /^(p|div|br|li|ul|ol|tr|td|th|table|section|article|header|footer|blockquote|pre|hr|dd|dt|figcaption|aside|main|nav)$/i;

/* Visible text of an HTML document, split into blocks at h1–h6 headings. */
export function htmlToBlocks(html: string): { title: string | null; author: string | null; blocks: TextBlock[]; firstHeading: string | null } {
  const title = firstElementText(html, "title");
  const metaAuthor = /<meta\b[^>]*name\s*=\s*["']author["'][^>]*>/i.exec(html);
  const author = metaAuthor ? attr(metaAuthor[0], "content") : null;
  const body = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|svg|head)\b[\s\S]*?<\/\1\s*>/gi, " ");

  const blocks: TextBlock[] = [];
  let heading = "";
  let firstHeading: string | null = null;
  let buf = "";
  const flush = () => {
    if (buf.trim()) blocks.push({ text: buf, page: null, heading });
    buf = "";
  };
  const tokens = body.split(/(<[^>]+>)/);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (!t.startsWith("<")) {
      buf += decodeEntities(t.replace(/\s+/g, " "));
      continue;
    }
    const m = /^<\/?\s*([a-z0-9]+)/i.exec(t);
    const name = m?.[1] ?? "";
    const hm = /^h([1-6])$/i.exec(name);
    if (hm && !t.startsWith("</")) {
      // collect the heading's text up to its closing tag
      let text = "";
      let j = i + 1;
      for (; j < tokens.length && !new RegExp(`^</\\s*${name}\\s*>`, "i").test(tokens[j]!); j++) {
        if (!tokens[j]!.startsWith("<")) text += decodeEntities(tokens[j]!);
      }
      i = j;
      flush();
      heading = text.replace(/\s+/g, " ").trim();
      firstHeading ??= heading || null;
      continue;
    }
    if (BLOCK_TAGS.test(name)) buf += "\n\n";
  }
  flush();
  return { title, author, blocks, firstHeading };
}

export function extractHtml(bytes: Uint8Array): Extraction {
  const d = decodeText(bytes);
  if (!d) return { kind: "failed", format: "html", mediaType: "text/html", message: "This file does not contain readable text." };
  const r = htmlToBlocks(d.text);
  const problems: Problem[] = d.encoding === "utf-8" ? [] : [{ level: "warning", message: "The file is not UTF-8; it was read as Windows-1252." }];
  return extracted({
    format: "html", mediaType: "text/html", title: r.title ?? r.firstHeading, author: r.author, sourceUpdatedAt: null, pageCount: null,
    blocks: r.blocks, problems, confidence: d.encoding === "utf-8" ? 0.9 : 0.75,
  });
}

/* ------------------------------------------------------------ zip containers */

export function unzipEntries(bytes: Uint8Array, max = 300 * 1024 * 1024): Record<string, Uint8Array> {
  let total = 0;
  return unzipSync(bytes, {
    filter: (f) => {
      total += f.originalSize;
      if (total > max) throw new Error("The archive expands to more than 300 MB.");
      return true;
    },
  });
}

const xmlText = (b: Uint8Array | undefined) => (b ? decodeUtf8(b) ?? "" : "");

/* ------------------------------------------------------------ DOCX */

export function extractDocx(bytes: Uint8Array): Extraction {
  const mediaType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  let files: Record<string, Uint8Array>;
  try {
    files = unzipEntries(bytes);
  } catch (e) {
    return { kind: "failed", format: "docx", mediaType, message: `This Word document could not be opened: ${(e as Error).message}` };
  }
  const xml = xmlText(files["word/document.xml"]);
  if (!xml) return { kind: "failed", format: "docx", mediaType, message: "This Word document has no main text (word/document.xml is missing)." };
  const core = xmlText(files["docProps/core.xml"]);
  const problems: Problem[] = [];
  if (files["word/vbaProject.bin"]) problems.push({ level: "warning", message: "The document contains macros; they were ignored." });

  const blocks: TextBlock[] = [];
  let heading = "";
  let docTitle: string | null = null;
  let buf: string[] = [];
  const flush = () => {
    if (buf.join("").trim()) blocks.push({ text: buf.join("\n\n"), page: null, heading });
    buf = [];
  };
  const body = xml.replace(/<w:(del|instrText)\b[\s\S]*?<\/w:\1>/g, ""); // deleted (tracked) text and field codes are not content
  for (const p of body.match(/<w:p\b[\s\S]*?<\/w:p>|<w:p\b[^>]*\/>/g) ?? []) {
    const style = /<w:pStyle\b[^>]*w:val="([^"]+)"/.exec(p)?.[1] ?? "";
    let raw = "";
    for (const m of p.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:(?:br|cr)\b[^>]*\/>/g)) {
      raw += m[1] !== undefined ? m[1] : m[0].startsWith("<w:tab") ? "\t" : "\n";
    }
    const text = decodeEntities(raw).trim();
    if (/^(Heading\d|Title)$/i.test(style) && text) {
      flush();
      heading = text;
      if (/^Title$/i.test(style)) docTitle ??= text;
      continue;
    }
    if (text) buf.push(text);
  }
  flush();
  const tables = (body.match(/<w:tbl\b/g) ?? []).length;
  if (tables) problems.push({ level: "warning", message: `${tables} table(s) were read as plain text; columns may run together.` });
  if (Object.keys(files).some((n) => n.startsWith("word/media/"))) problems.push({ level: "warning", message: "Images in the document were not read (no text recognition yet)." });
  return extracted({
    format: "docx", mediaType, title: firstElementText(core, "title") ?? docTitle, author: firstElementText(core, "creator"),
    sourceUpdatedAt: isoDate(firstElementText(core, "modified")), pageCount: null, blocks, problems, confidence: tables ? 0.85 : 0.95,
  });
}

/* ------------------------------------------------------------ EPUB */

const resolve = (base: string, href: string) => {
  const parts = (base.includes("/") ? base.slice(0, base.lastIndexOf("/") + 1) + href : href).split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "..") out.pop();
    else if (p !== "." && p !== "") out.push(p);
  }
  return decodeURIComponent(out.join("/").split("#")[0]!);
};

export function extractEpub(bytes: Uint8Array): Extraction {
  const mediaType = "application/epub+zip";
  let files: Record<string, Uint8Array>;
  try {
    files = unzipEntries(bytes);
  } catch (e) {
    return { kind: "failed", format: "epub", mediaType, message: `This EPUB could not be opened: ${(e as Error).message}` };
  }
  if (files["META-INF/encryption.xml"] && /EncryptedData/.test(xmlText(files["META-INF/encryption.xml"]))) {
    return { kind: "failed", format: "epub", mediaType, message: "This EPUB is encrypted (DRM), so its text cannot be read. The file was kept." };
  }
  const container = xmlText(files["META-INF/container.xml"]);
  const opfPath = /<rootfile\b[^>]*full-path\s*=\s*"([^"]+)"/.exec(container)?.[1];
  const opf = opfPath ? xmlText(files[opfPath]) : "";
  if (!opfPath || !opf) return { kind: "failed", format: "epub", mediaType, message: "This EPUB has no package document, so its contents cannot be found." };

  const manifest = new Map<string, string>();
  for (const item of opf.match(/<item\b[^>]*>/g) ?? []) {
    const id = attr(item, "id");
    const href = attr(item, "href");
    if (id && href) manifest.set(id, resolve(opfPath, href));
  }
  const spine = (opf.match(/<itemref\b[^>]*>/g) ?? []).filter((t) => attr(t, "linear") !== "no").map((t) => attr(t, "idref") ?? "");
  const problems: Problem[] = [];
  const blocks: TextBlock[] = [];
  let read = 0;
  spine.forEach((idref, n) => {
    const path = manifest.get(idref);
    const data = path ? files[path] : undefined;
    if (!path || !data) {
      problems.push({ level: "error", message: `Chapter ${n + 1} (${idref || "unnamed"}) is missing from the file and was not imported.` });
      return;
    }
    const html = decodeUtf8(data);
    if (html === null) {
      problems.push({ level: "error", message: `Chapter ${n + 1} (${path}) is not valid UTF-8 text and was not imported.` });
      return;
    }
    const r = htmlToBlocks(html);
    const chapter = r.firstHeading ?? r.title ?? `Chapter ${n + 1}`;
    for (const b of r.blocks) blocks.push({ ...b, heading: b.heading || chapter });
    read++;
  });
  if (!spine.length) problems.push({ level: "error", message: "The EPUB lists no chapters." });
  return extracted({
    format: "epub", mediaType, title: firstElementText(opf, "title"), author: firstElementText(opf, "creator"),
    sourceUpdatedAt: isoDate(/<meta\b[^>]*property="dcterms:modified"[^>]*>([^<]*)</.exec(opf)?.[1] ?? null), pageCount: null, blocks, problems,
    confidence: spine.length ? 0.9 * (read / spine.length) : 0,
  });
}

/* ------------------------------------------------------------ PDF (reader injected per platform) */

export interface PdfText {
  pages: string[]; // text of each page, in order
  title: string | null;
  author: string | null;
  modified: string | null; // ISO or PDF date
}
/* Reads a PDF's text layer. Throws an Error whose name is "PasswordException" for protected files. */
export type PdfReader = (bytes: Uint8Array) => Promise<PdfText>;

/* Text recognition (OCR) on the device: an image (each frame of a multi-page TIFF is a page), or
   the listed pages (1-based) of a PDF rendered as images. Confidence is 0–1. Pages with no text
   come back with "". Throws when recognition cannot run. */
export interface OcrPage {
  page: number;
  text: string;
  confidence: number;
}
export type OcrReader = (bytes: Uint8Array, target: { kind: "image" } | { kind: "pdf"; pages: number[] }) => Promise<OcrPage[]>;

const pct = (x: number) => `${Math.round(x * 100)}%`;
const OCR_NOTE = "Check quotations from it against the original.";

/* An image: its text through OCR when the device has it, otherwise kept for later. */
export async function extractImage(bytes: Uint8Array, mediaType: string, ocr: OcrReader | undefined): Promise<Extraction> {
  const base = { format: "image" as const, mediaType, title: null, author: null, sourceUpdatedAt: null };
  if (!ocr) return extracted({ ...base, pageCount: null, blocks: [], problems: [], confidence: 0, needsOcr: true });
  let pages: OcrPage[];
  try {
    pages = await ocr(bytes, { kind: "image" });
  } catch (e) {
    return extracted({
      ...base, pageCount: null, blocks: [], confidence: 0, needsOcr: true,
      problems: [{ level: "error", message: `Text recognition (OCR) failed: ${(e as Error)?.message ?? String(e)}` }],
    });
  }
  const read = pages.filter((p) => p.text.trim());
  const multi = pages.length > 1;
  const blocks = read.map((p) => ({ text: p.text, page: multi ? p.page : null, heading: "" }));
  const confidence = read.length ? read.reduce((s, p) => s + p.confidence, 0) / read.length : 0;
  const problems: Problem[] = read.length
    ? [{ level: "warning", message: `The text was read from the image by text recognition (OCR) on this device, confidence ${pct(confidence)}. ${OCR_NOTE}` }]
    : [{ level: "error", message: "Text recognition (OCR) found no text in this image." }];
  if (read.length && read.length < pages.length) {
    const blank = pages.filter((p) => !p.text.trim()).map((p) => p.page);
    problems.push({ level: "error", message: `No text was recognised on ${blank.length} of ${pages.length} pages: ${listPages(blank)}.` });
  }
  return extracted({ ...base, pageCount: multi ? pages.length : null, blocks, problems, confidence: confidence * 0.9 });
}

/* "D:20240131120000Z" → ISO */
export function pdfDate(s: string | null): string | null {
  if (!s) return null;
  const m = /^D?:?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(s);
  if (!m) return isoDate(s);
  const [, y, mo = "01", d = "01", h = "00", mi = "00", se = "00"] = m;
  return isoDate(`${y}-${mo}-${d}T${h}:${mi}:${se}Z`);
}

export async function extractPdf(bytes: Uint8Array, reader: PdfReader | undefined, ocr?: OcrReader): Promise<Extraction> {
  const mediaType = "application/pdf";
  if (!reader) return { kind: "failed", format: "pdf", mediaType, message: "PDF reading is not available on this device yet. The file was kept and can be indexed later." };
  let pdf: PdfText;
  try {
    pdf = await reader(bytes);
  } catch (e) {
    const err = e as Error;
    if (err?.name === "PasswordException") return { kind: "failed", format: "pdf", mediaType, message: "This PDF is password-protected, so its text cannot be read. The file was kept." };
    return { kind: "failed", format: "pdf", mediaType, message: `This PDF could not be read: ${err?.message ?? String(e)}` };
  }
  const blocks: TextBlock[] = [];
  const empty: number[] = [];
  pdf.pages.forEach((t, i) => {
    if (t.replace(/\s/g, "").length < 3) empty.push(i + 1);
    else blocks.push({ text: t, page: i + 1, heading: "" });
  });
  const problems: Problem[] = [];
  let unread = empty;
  let ocrScore = 0; // sum of OCR confidence over the pages it read
  let ocrRan = false;
  if (empty.length && ocr) {
    try {
      const got = await ocr(bytes, { kind: "pdf", pages: empty });
      const read = got.filter((p) => empty.includes(p.page) && p.text.trim());
      for (const p of read) blocks.push({ text: p.text, page: p.page, heading: "" });
      blocks.sort((a, b) => a.page! - b.page!);
      ocrScore = read.reduce((s, p) => s + p.confidence, 0);
      unread = empty.filter((n) => !read.some((p) => p.page === n));
      ocrRan = true;
      if (read.length) {
        problems.push({
          level: "warning",
          message: `${read.length} page${read.length === 1 ? "" : "s"} had no text layer and ${read.length === 1 ? "was" : "were"} read by text recognition (OCR) on this device: ${listPages(read.map((p) => p.page))}, confidence ${pct(ocrScore / read.length)}. ${OCR_NOTE}`,
        });
      }
    } catch (e) {
      problems.push({ level: "error", message: `Text recognition (OCR) failed: ${(e as Error)?.message ?? String(e)}` });
    }
  }
  const needsOcr = pdf.pages.length > 0 && unread.length === pdf.pages.length;
  if (!needsOcr && unread.length) {
    problems.push({
      level: "error",
      message: ocrRan
        ? `No text was recognised on ${unread.length} of ${pdf.pages.length} pages: ${listPages(unread)}.`
        : `${unread.length} of ${pdf.pages.length} pages have no text layer (likely scanned): ${listPages(unread)}. They need text recognition (OCR).`,
    });
  }
  if (!pdf.pages.length) problems.push({ level: "error", message: "The PDF has no pages." });
  const textPages = pdf.pages.length - empty.length;
  return extracted({
    format: "pdf", mediaType, title: pdf.title?.trim() || null, author: pdf.author?.trim() || null, sourceUpdatedAt: pdfDate(pdf.modified),
    pageCount: pdf.pages.length, blocks, problems, needsOcr, confidence: pdf.pages.length ? (0.85 * textPages + 0.9 * ocrScore) / pdf.pages.length : 0,
  });
}

const listPages = (ps: number[]) => (ps.length > 12 ? ps.slice(0, 12).join(", ") + ", …" : ps.join(", "));
