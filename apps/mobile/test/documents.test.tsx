/* The documents module seen from JavaScript (scripted here; the Swift side is tested on a Mac by
   ios-ci/swift-test.sh): PDF text and details, a password-protected PDF, text recognition for an
   image and for scanned PDF pages, and an image imported into the library and indexed through OCR,
   marked as such. Without the module, images are kept for later as before. */
import { describe, expect, it, jest } from "@jest/globals";
import { fireEvent, screen, within } from "@testing-library/react-native";
import { makePdf, PNG_1X1 } from "../../../packages/ingest/test/fixtures.ts";
import { type DocumentsNative, documentsOver, nativeDocuments } from "../src/documents.ts";
import { LibraryScreen } from "../src/views/Library.tsx";
import { SettingsScreen } from "../src/views/Settings.tsx";
import { mount } from "./harness.tsx";

function scripted(over: Partial<DocumentsNative> = {}): DocumentsNative {
  return {
    status: jest.fn(async () => ({ pdf: true, ocr: true, languages: ["en-US", "fr-FR", "de-DE"] })),
    readPdf: jest.fn(async () => ({ ok: true as const, pages: ["Typed page.", ""], title: "Scans", modified: "D:20250102030405Z" })),
    recognizeText: jest.fn(async (_d: Uint8Array, kind: "image" | "pdf", pages: number[]) => ({
      ok: true as const,
      pages: kind === "image" ? [{ page: 1, text: "SALT 2 KG\nRICE 5 KG", confidence: 0.93 }] : pages.map((page) => ({ page, text: `Scanned ${page}`, confidence: 1.4 })),
    })),
    ...over,
  };
}

describe("documents module bridge", () => {
  it("is absent without the native module", () => {
    expect(nativeDocuments(() => null)).toBeNull();
  });

  it("reads PDF text and details, and asks only for the pages it needs recognised", async () => {
    const mod = scripted();
    const docs = documentsOver(mod);
    expect(await docs.pdf(new Uint8Array([1]))).toEqual({ pages: ["Typed page.", ""], title: "Scans", author: null, modified: "D:20250102030405Z" });
    expect(await docs.ocr(new Uint8Array([1]), { kind: "pdf", pages: [2] })).toEqual([{ page: 2, text: "Scanned 2", confidence: 1 }]); // clamped
    expect(mod.recognizeText).toHaveBeenCalledWith(expect.any(Uint8Array), "pdf", [2]);
    await docs.ocr(new Uint8Array([1]), { kind: "image" });
    expect(mod.recognizeText).toHaveBeenLastCalledWith(expect.any(Uint8Array), "image", []);
  });

  it("turns refusals into errors the ingest code understands", async () => {
    const docs = documentsOver(scripted({
      readPdf: async () => ({ ok: false as const, code: "password", message: "This PDF is password-protected." }),
      recognizeText: async () => ({ ok: false as const, code: "unreadable", message: "This image could not be read." }),
    }));
    await expect(docs.pdf(new Uint8Array())).rejects.toMatchObject({ name: "PasswordException", message: "This PDF is password-protected." });
    await expect(docs.ocr(new Uint8Array(), { kind: "image" })).rejects.toMatchObject({ name: "DocumentError", code: "unreadable" });
  });
});

describe("library import with the documents module (iPhone)", () => {
  it("indexes an image through on-device OCR and says so", async () => {
    const { files, runtime, transport } = await mount(<LibraryScreen />, { documents: documentsOver(scripted()) });
    await fireEvent.press(await screen.findByRole("radio", { name: "Fortress Identity · 0" }));
    files.next = [{ name: "pantry-label.png", bytes: PNG_1X1, mediaType: "image/png" }];
    await fireEvent.press(screen.getByRole("button", { name: "Choose files to import" }));
    const row = within(await screen.findByLabelText("Import pantry-label.png"));
    expect(await row.findByText("Indexed")).toBeTruthy();
    expect(row.getByText(/read from the image by text recognition \(OCR\) on this device, confidence 93%/)).toBeTruthy();
    const [doc] = await runtime.store.listDocuments();
    expect(doc).toMatchObject({ format: "image", status: "indexed" });
    const hits = await runtime.knowledge.search("rice", {}, 3);
    expect(hits.hits[0]?.chunk.text).toContain("RICE 5 KG");
    expect(transport).not.toHaveBeenCalled();
  });

  it("indexes a PDF's text layer and its scanned pages", async () => {
    const { files, runtime } = await mount(<LibraryScreen />, { documents: documentsOver(scripted()) });
    await fireEvent.press(await screen.findByRole("radio", { name: "Fortress Identity · 0" }));
    files.next = [{ name: "scans.pdf", bytes: makePdf([["x"]]), mediaType: "application/pdf" }];
    await fireEvent.press(screen.getByRole("button", { name: "Choose files to import" }));
    const row = within(await screen.findByLabelText("Import scans.pdf"));
    expect(await row.findByText("Indexed")).toBeTruthy();
    expect(row.getByText(/1 page had no text layer and was read by text recognition \(OCR\) on this device: 2/)).toBeTruthy();
    const [doc] = await runtime.store.listDocuments();
    expect(doc).toMatchObject({ title: "Scans", page_count: 2, source_updated_at: "2025-01-02T03:04:05.000Z" });
    const [chunk] = await runtime.store.listChunks(doc!.id); // two short pages make one passage
    expect(chunk).toMatchObject({ page_start: 1, page_end: 2 });
    expect(chunk!.text).toContain("Scanned 2");
  });

  it("without the module, an image is kept and marked for text recognition later", async () => {
    const { files, runtime } = await mount(<LibraryScreen />);
    await fireEvent.press(await screen.findByRole("radio", { name: "Fortress Identity · 0" }));
    files.next = [{ name: "pantry-label.png", bytes: PNG_1X1, mediaType: "image/png" }];
    await fireEvent.press(screen.getByRole("button", { name: "Choose files to import" }));
    expect(await within(await screen.findByLabelText("Import pantry-label.png")).findByText("Needs OCR")).toBeTruthy();
    expect((await runtime.store.listDocuments())[0]).toMatchObject({ status: "needs_ocr" });
  });

  it("This build shows whether the documents module is present", async () => {
    await mount(<SettingsScreen focus="build" />, { documents: documentsOver(scripted()) });
    expect(await screen.findByText("PDF text and text recognition on this iPhone · 3 recognition languages")).toBeTruthy();
  });
});
