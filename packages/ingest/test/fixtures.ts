/* Builders for small, valid test documents (DOCX, EPUB, PDF, PNG). Used by the tests and by
   scripts/make-samples.ts, so the sample library can be regenerated exactly. */

import { strToU8, zipSync } from "fflate";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export interface DocxParagraph {
  text: string;
  style?: "Title" | "Heading1" | "Heading2";
}

export function makeDocx(paragraphs: DocxParagraph[], meta: { title?: string; creator?: string; modified?: string } = {}): Uint8Array {
  const body = paragraphs
    .map((p) => `<w:p>${p.style ? `<w:pPr><w:pStyle w:val="${p.style}"/></w:pPr>` : ""}<w:r><w:t xml:space="preserve">${esc(p.text)}</w:t></w:r></w:p>`)
    .join("");
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
        `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
        `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    ),
    "word/document.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
    ),
    "docProps/core.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
        `xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
        (meta.title ? `<dc:title>${esc(meta.title)}</dc:title>` : "") +
        (meta.creator ? `<dc:creator>${esc(meta.creator)}</dc:creator>` : "") +
        (meta.modified ? `<dcterms:modified xsi:type="dcterms:W3CDTF">${meta.modified}</dcterms:modified>` : "") +
        `</cp:coreProperties>`,
    ),
  };
  return zipSync(files, { mtime: new Date("2026-01-01T00:00:00Z") });
}

export interface EpubChapter {
  title: string;
  paragraphs: string[];
}

export function makeEpub(chapters: EpubChapter[], meta: { title: string; creator?: string; missingChapter?: number; encrypted?: boolean }): Uint8Array {
  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": strToU8(
      `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>` +
        `<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    ),
    "OEBPS/content.opf": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">` +
        `<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:fortress:sample</dc:identifier>` +
        `<dc:title>${esc(meta.title)}</dc:title>${meta.creator ? `<dc:creator>${esc(meta.creator)}</dc:creator>` : ""}<dc:language>en</dc:language>` +
        `<meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest>` +
        chapters.map((_, i) => `<item id="c${i + 1}" href="text/ch${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join("") +
        `</manifest><spine>${chapters.map((_, i) => `<itemref idref="c${i + 1}"/>`).join("")}</spine></package>`,
    ),
  };
  chapters.forEach((c, i) => {
    if (meta.missingChapter === i) return;
    files[`OEBPS/text/ch${i + 1}.xhtml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${esc(c.title)}</title></head><body>` +
        `<h1>${esc(c.title)}</h1>${c.paragraphs.map((p) => `<p>${esc(p)}</p>`).join("")}</body></html>`,
    );
  });
  if (meta.encrypted) {
    files["META-INF/encryption.xml"] = strToU8(`<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><EncryptedData/></encryption>`);
  }
  return zipSync(files, { mtime: new Date("2026-01-01T00:00:00Z") });
}

/* A minimal valid PDF (1.4) with one text page per entry; an empty entry gives a page with no text (like a scan). */
export function makePdf(pages: string[][], meta: { title?: string; author?: string; modDate?: string } = {}): Uint8Array {
  const pdfStr = (s: string) => "(" + s.replace(/[\\()]/g, (c) => "\\" + c) + ")";
  const objects: string[] = [];
  const add = (body: string) => objects.push(body) ; // object number = index + 1
  const pageCount = pages.length;
  // 1: catalog, 2: pages, 3: font, then per page: page + content, then info
  add("<< /Type /Catalog /Pages 2 0 R >>");
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  add(`<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  pages.forEach((lines, i) => {
    const stream = lines.length ? `BT /F1 12 Tf 72 720 Td 16 TL ${lines.map((l) => `${pdfStr(l)} Tj T*`).join(" ")} ET` : "";
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  const infoNum = objects.length + 1;
  add(`<< ${meta.title ? `/Title ${pdfStr(meta.title)} ` : ""}${meta.author ? `/Author ${pdfStr(meta.author)} ` : ""}${meta.modDate ? `/ModDate ${pdfStr(meta.modDate)} ` : ""}/Producer (Fortress test fixtures) >>`);

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${infoNum} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return strToU8(out);
}

/* A valid 1×1 grey PNG. */
export const PNG_1X1 = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00,
  0x01, 0x08, 0x00, 0x00, 0x00, 0x00, 0x3a, 0x7e, 0x9b, 0x55, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x68, 0x00,
  0x00, 0x00, 0x82, 0x00, 0x81, 0x77, 0xcd, 0x72, 0xb6, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

/* The start of an old binary Word (.doc) file: an OLE compound document header. */
export const OLE_DOC_HEADER = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0, 0, 0, 0, 0, 0x3e, 0, 3, 0, 0xfe, 0xff]);
