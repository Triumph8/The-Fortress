import { describe, expect, it } from "vitest";
import { strToU8 } from "fflate";
import type { Extraction } from "@fortress/core";
import { createExtractor, decodeUtf8, detectFormat, type OcrReader, type PdfReader } from "../src/index.ts";
import { makeDocx, makeEpub, makePdf, OLE_DOC_HEADER, PNG_1X1 } from "./fixtures.ts";

/* pdf.js, as the web app uses it (legacy build for Node). */
const pdfjsReader: PdfReader = async (bytes) => {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: bytes.slice(), disableFontFace: true, verbosity: 0 }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    pages.push(content.items.map((x) => ("str" in x ? x.str + (x.hasEOL ? "\n" : " ") : "")).join(""));
  }
  const info = (await doc.getMetadata()).info as Record<string, string | undefined>;
  return { pages, title: info.Title ?? null, author: info.Author ?? null, modified: info.ModDate ?? null };
};

const extract = createExtractor({ pdf: pdfjsReader });
const run = (name: string, bytes: Uint8Array) => extract({ name, bytes });
const ok = (e: Extraction) => {
  if (e.kind !== "extracted") throw new Error(`expected extraction, got ${e.kind}: ${"message" in e ? e.message : ""}`);
  return e;
};
const allText = (e: Extraction & { kind: "extracted" }) => e.blocks.map((b) => b.text).join("\n");

describe("format detection", () => {
  it.each([
    ["a.txt", strToU8("hello"), "txt"],
    ["noext", strToU8("hello"), "txt"],
    ["a.md", strToU8("# Hi"), "markdown"],
    ["a.htm", strToU8("<p>x</p>"), "html"],
    ["page", strToU8("<!DOCTYPE html><html><body>x</body></html>"), "html"],
    ["a.docx", makeDocx([{ text: "x" }]), "docx"],
    ["a.epub", makeEpub([{ title: "C", paragraphs: ["x"] }], { title: "B" }), "epub"],
    ["renamed.bin", makePdf([["x"]]), "pdf"],
    ["photo.png", PNG_1X1, "image"],
  ] as const)("%s → %s", (name, bytes, format) => {
    expect(detectFormat(name, bytes)).toMatchObject({ ok: true, format });
  });

  it.each([
    ["old.doc", OLE_DOC_HEADER, /Old Word documents \(\.doc\) are not supported/],
    ["data.bin", new Uint8Array([0, 1, 2, 3, 0, 255]), /not supported\. Supported: PDF/],
    ["fake.pdf", strToU8("not a pdf"), /named \.pdf but its contents are not a valid PDF/],
    ["empty.txt", new Uint8Array(), /empty/],
    ["notes.csv", strToU8("a,b"), /\.csv files are not supported/],
    ["archive.zip", strToU8("PK\u0003\u0004broken"), /damaged zip/],
  ] as const)("%s is rejected with a clear message", (name, bytes, message) => {
    const d = detectFormat(name, bytes);
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.message).toMatch(message);
  });
});

describe("text decoding", () => {
  it("decodes UTF-8 strictly and rejects invalid sequences", () => {
    expect(decodeUtf8(strToU8("café — ünïcode 🎉"))).toBe("café — ünïcode 🎉");
    expect(decodeUtf8(new Uint8Array([0xef, 0xbb, 0xbf, 0x41]))).toBe("A");
    expect(decodeUtf8(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBeNull(); // Latin-1 "café"
    expect(decodeUtf8(new Uint8Array([0xc3]))).toBeNull(); // truncated
  });

  it("reads non-UTF-8 text as Windows-1252 and says so", async () => {
    const e = ok(await run("old.txt", new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x20, 0x93, 0x71, 0x94])));
    expect(allText(e)).toBe("café “q”");
    expect(e.problems[0]!.message).toMatch(/not UTF-8/);
    expect(e.confidence).toBe(0.8);
  });
});

describe("extraction", () => {
  it("Markdown: front matter, headings and fenced code", async () => {
    const md = "---\ntitle: \"Field Notes\"\nauthor: Sam\ndate: 2025-05-01\n---\nIntro line.\n\n## Knots\nBowline.\n```\n# not a heading\n```\n";
    const e = ok(await run("n.md", strToU8(md)));
    expect([e.title, e.author, e.sourceUpdatedAt]).toEqual(["Field Notes", "Sam", "2025-05-01T00:00:00.000Z"]);
    expect(e.blocks.map((b) => b.heading)).toEqual(["", "Knots"]);
    expect(e.blocks[1]!.text).toContain("# not a heading");
  });

  it("Markdown without front matter takes the first # heading as title", async () => {
    expect(ok(await run("x.md", strToU8("# The Title\n\nBody"))).title).toBe("The Title");
  });

  it("HTML: title, author, headings; scripts and styles dropped; entities decoded", async () => {
    const html = `<html><head><title>Swing &amp; Hinge</title><meta name="author" content="Coach K"><style>p{}</style></head>
      <body><script>alert("x")</script><h1>Basics</h1><p>Hinge at the hips &mdash; not the knees.</p><h2>Breathing</h2><p>Exhale&nbsp;at the top.</p></body></html>`;
    const e = ok(await run("s.html", strToU8(html)));
    expect([e.title, e.author]).toEqual(["Swing & Hinge", "Coach K"]);
    expect(e.blocks.map((b) => [b.heading, b.text.trim()])).toEqual([["Basics", "Hinge at the hips — not the knees."], ["Breathing", "Exhale at the top."]]);
    expect(allText(e)).not.toMatch(/alert|p\{\}/);
  });

  it("DOCX: core properties, heading styles, paragraphs", async () => {
    const bytes = makeDocx(
      [{ text: "Starter Guide", style: "Title" }, { text: "Feeding", style: "Heading1" }, { text: "Equal weights of flour & water." }, { text: "Keep it warm." }],
      { title: "Sourdough Starter", creator: "Home Kitchen", modified: "2025-03-04T05:06:07Z" },
    );
    const e = ok(await run("s.docx", bytes));
    expect([e.format, e.title, e.author, e.sourceUpdatedAt]).toEqual(["docx", "Sourdough Starter", "Home Kitchen", "2025-03-04T05:06:07.000Z"]);
    expect(e.blocks).toEqual([{ text: "Equal weights of flour & water.\n\nKeep it warm.", page: null, heading: "Feeding" }]);
  });

  it("EPUB: spine order, chapter headings, OPF metadata", async () => {
    const bytes = makeEpub([{ title: "One", paragraphs: ["First."] }, { title: "Two", paragraphs: ["Second."] }], { title: "Letters", creator: "A. Scribe" });
    const e = ok(await run("b.epub", bytes));
    expect([e.title, e.author, e.problems]).toEqual(["Letters", "A. Scribe", []]);
    expect(e.blocks.map((b) => [b.heading, b.text.trim()])).toEqual([["One", "First."], ["Two", "Second."]]);
  });

  it("EPUB with a missing chapter is partial, and says which chapter", async () => {
    const bytes = makeEpub([{ title: "One", paragraphs: ["First."] }, { title: "Two", paragraphs: ["Second."] }], { title: "L", missingChapter: 1 });
    const e = ok(await run("b.epub", bytes));
    expect(e.problems).toEqual([{ level: "error", message: expect.stringMatching(/Chapter 2 .* missing/) }]);
    expect(e.confidence).toBeCloseTo(0.45);
  });

  it("encrypted EPUB fails with an explanation", async () => {
    const e = await run("drm.epub", makeEpub([{ title: "One", paragraphs: ["x"] }], { title: "L", encrypted: true }));
    expect(e).toMatchObject({ kind: "failed", format: "epub", message: expect.stringMatching(/encrypted \(DRM\)/) });
  });

  it("PDF: text per page with page numbers and document info", async () => {
    const e = ok(await run("k.pdf", makePdf([["Bowline: a fixed loop."], ["Clove hitch: quick to tie."]], { title: "Knots", author: "Field Desk", modDate: "D:20250102030405Z" })));
    expect([e.title, e.author, e.sourceUpdatedAt, e.pageCount, e.needsOcr]).toEqual(["Knots", "Field Desk", "2025-01-02T03:04:05.000Z", 2, false]);
    expect(e.blocks.map((b) => [b.page, b.text.trim()])).toEqual([[1, "Bowline: a fixed loop."], [2, "Clove hitch: quick to tie."]]);
  });

  it("PDF with a page lacking text reports that page", async () => {
    const e = ok(await run("k.pdf", makePdf([["Page one text."], [], ["Page three text."]])));
    expect(e.problems).toEqual([{ level: "error", message: expect.stringMatching(/1 of 3 pages have no text layer .*: 2\./) }]);
  });

  it("PDF with no text at all needs OCR", async () => {
    expect(ok(await run("scan.pdf", makePdf([[], []]))).needsOcr).toBe(true);
  });

  it("PDF without a reader on this platform fails with an explanation (file kept)", async () => {
    const e = await createExtractor()({ name: "k.pdf", bytes: makePdf([["x"]]) });
    expect(e).toMatchObject({ kind: "failed", message: expect.stringMatching(/not available on this device/) });
  });

  it("a corrupt PDF fails with the reader's error", async () => {
    const e = await run("bad.pdf", strToU8("%PDF-1.4\ngarbage"));
    expect(e).toMatchObject({ kind: "failed", format: "pdf", message: expect.stringMatching(/could not be read/) });
  });

  it("images need OCR and have no text", async () => {
    expect(ok(await run("photo.png", PNG_1X1))).toMatchObject({ format: "image", mediaType: "image/png", needsOcr: true, blocks: [] });
  });

  describe("with text recognition (OCR) on the device", () => {
    const calls: unknown[] = [];
    const ocr: OcrReader = async (_bytes, target) => {
      calls.push(target);
      if (target.kind === "image") return [{ page: 1, text: "SALT  2 kg\nRICE  5 kg", confidence: 0.92 }];
      return target.pages.map((page) => ({ page, text: page === 4 ? "" : `Scanned page ${page} text.`, confidence: 0.8 }));
    };
    const withOcr = createExtractor({ pdf: pdfjsReader, ocr });

    it("reads an image's text, says it came from OCR, and with what confidence", async () => {
      const e = ok(await withOcr({ name: "label.png", bytes: PNG_1X1 }));
      expect(e).toMatchObject({ format: "image", needsOcr: false, pageCount: null });
      expect(e.blocks).toEqual([{ text: "SALT  2 kg\nRICE  5 kg", page: null, heading: "" }]);
      expect(e.problems).toEqual([{ level: "warning", message: expect.stringMatching(/^The text was read from the image by text recognition \(OCR\) on this device, confidence 92%\. Check quotations/) }]);
      expect(e.confidence).toBeCloseTo(0.828);
    });

    it("recognises only the PDF pages without a text layer, in page order, and lists pages it could not read", async () => {
      calls.length = 0;
      const e = ok(await withOcr({ name: "mixed.pdf", bytes: makePdf([["Typed page one."], [], ["Typed page three."], []]) }));
      expect(calls).toEqual([{ kind: "pdf", pages: [2, 4] }]);
      expect(e.blocks.map((b) => [b.page, b.text.trim()])).toEqual([[1, "Typed page one."], [2, "Scanned page 2 text."], [3, "Typed page three."]]);
      expect(e.needsOcr).toBe(false);
      expect(e.problems).toEqual([
        { level: "warning", message: expect.stringMatching(/^1 page had no text layer and was read by text recognition \(OCR\) on this device: 2, confidence 80%/) },
        { level: "error", message: "No text was recognised on 1 of 4 pages: 4." },
      ]);
      expect(e.confidence).toBeCloseTo((0.85 * 2 + 0.9 * 0.8) / 4);
    });

    it("a fully scanned PDF is indexed through OCR instead of waiting for it", async () => {
      const e = ok(await withOcr({ name: "scan.pdf", bytes: makePdf([[], []]) }));
      expect(e.needsOcr).toBe(false);
      expect(e.blocks.map((b) => b.page)).toEqual([1, 2]);
    });

    it("when recognition fails, the file is kept for later with the reason", async () => {
      const failing = createExtractor({ pdf: pdfjsReader, ocr: async () => { throw new Error("Vision is unavailable"); } });
      const img = ok(await failing({ name: "label.png", bytes: PNG_1X1 }));
      expect(img).toMatchObject({ needsOcr: true, problems: [{ level: "error", message: "Text recognition (OCR) failed: Vision is unavailable" }] });
      const pdf = ok(await failing({ name: "scan.pdf", bytes: makePdf([[], []]) }));
      expect(pdf.needsOcr).toBe(true);
      expect(pdf.problems[0]).toEqual({ level: "error", message: "Text recognition (OCR) failed: Vision is unavailable" });
    });

    it("an image with no recognisable text is reported, not indexed", async () => {
      const blank = createExtractor({ ocr: async () => [{ page: 1, text: "  ", confidence: 0 }] });
      const e = ok(await blank({ name: "sky.png", bytes: PNG_1X1 }));
      expect(e.blocks).toEqual([]);
      expect(e.problems).toEqual([{ level: "error", message: "Text recognition (OCR) found no text in this image." }]);
    });
  });

  it("unsupported files are reported, not extracted", async () => {
    expect(await run("old.doc", OLE_DOC_HEADER)).toEqual({ kind: "unsupported", message: expect.stringMatching(/\.docx or PDF/) });
  });
});
