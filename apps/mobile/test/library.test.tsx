/* Library on the iPhone: the initial collections, import through the (scripted) file picker with
   per-file status, keyword search with citations, the document inspector with notes and a confirmed
   delete, and a collection export through the (scripted) share sheet. Nothing reaches the network. */
import { describe, expect, it } from "@jest/globals";
import { unzipBundle } from "@fortress/storage";
import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { LibraryScreen } from "../src/views/Library.tsx";
import { mount } from "./harness.tsx";

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole("button", { name }));
const text = (name: string, body: string, mediaType = "text/markdown") => ({ name, bytes: new TextEncoder().encode(body), mediaType });
/* Collections are listed alphabetically; the tests work in "Fortress Identity". */
async function openIdentity() {
  await fireEvent.press(await screen.findByRole("radio", { name: "Fortress Identity · 0" }));
}
const NOTES = "# Glacier notes\n\nThe crystal spires of the northern glacier catch the morning light.\n\nIce caves keep a steady temperature all winter.";

describe("Library (iPhone)", () => {
  it("starts with the initial collections and imports files on the device", async () => {
    const { files, transport, runtime } = await mount(<LibraryScreen />);
    expect(await screen.findByRole("radio", { name: "Fortress Identity · 0" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Language and History · 0" })).toBeTruthy();
    await openIdentity();

    files.next = [text("glacier.md", NOTES), text("scan.pdf", "%PDF-1.7 not really", "application/pdf")];
    await press("Choose files to import");
    expect(files.picks).toEqual([{ multiple: true }]);
    expect(await screen.findByText("Finished 2 files.")).toBeTruthy();
    const glacier = within(screen.getByLabelText("Import glacier.md"));
    expect(glacier.getByText("Indexed")).toBeTruthy();
    expect(glacier.getByText(/passage.* · keyword index only/)).toBeTruthy();
    // No PDF reader until the native module: the file is kept and marked, not silently dropped.
    const pdf = within(screen.getByLabelText("Import scan.pdf"));
    expect(pdf.getByText("Not indexed")).toBeTruthy();
    expect(pdf.getByText(/PDF reading is not available on this device yet/)).toBeTruthy();
    expect(await screen.findByRole("radio", { name: "Fortress Identity · 2" })).toBeTruthy();

    // the same bytes again are a duplicate
    files.next = [text("glacier-again.md", NOTES)];
    await press("Choose files to import");
    expect(await within(await screen.findByLabelText("Import glacier-again.md")).findByText("Duplicate")).toBeTruthy();

    expect((await runtime.store.listDocuments()).length).toBe(2);
    expect(transport).not.toHaveBeenCalled();
  });

  it("finds passages with citations and opens the source", async () => {
    const { files } = await mount(<LibraryScreen />);
    await openIdentity();
    files.next = [text("glacier.md", NOTES)];
    await fireEvent.press(await screen.findByRole("button", { name: "Choose files to import" }));
    await screen.findByText("Finished 1 file.");

    await fireEvent.changeText(screen.getByLabelText("Search words"), "ice caves");
    await press("Search");
    const results = within(await screen.findByLabelText("Search results"));
    expect(results.getByText(/1 passage found · keyword search/)).toBeTruthy();
    expect(results.getByText(/Ice caves keep a steady temperature/)).toBeTruthy();
    await fireEvent.press(results.getByRole("button", { name: /^Open Glacier notes/ }));

    expect(await screen.findByLabelText("Document inspector")).toBeTruthy();
    expect(screen.getByText(/^glacier\.md · Markdown · \d+ B$/)).toBeTruthy();
  });

  it("inspects a document, adds a labelled note and deletes it only after asking", async () => {
    const { files, runtime } = await mount(<LibraryScreen />);
    await openIdentity();
    files.next = [text("glacier.md", NOTES)];
    await fireEvent.press(await screen.findByRole("button", { name: "Choose files to import" }));
    await screen.findByText("Finished 1 file.");
    await press("Inspect Glacier notes");

    await fireEvent.changeText(await screen.findByLabelText("Note"), "The caves are probably limestone.");
    await fireEvent.press(screen.getByRole("radio", { name: "Inference" }));
    await press("Add note");
    expect(await screen.findByText("The caves are probably limestone.")).toBeTruthy();
    expect(screen.getAllByText("Inference")).toHaveLength(2); // the choice, and the tag on the note
    expect(screen.getByText("by you")).toBeTruthy();

    await press("Delete document");
    expect(screen.getByText(/its passage and its index entries, and its notes\? This cannot be undone\./)).toBeTruthy();
    await press("Cancel");
    expect((await runtime.store.listDocuments()).length).toBe(1);
    await press("Delete document");
    await press("Delete permanently");
    expect(await screen.findByRole("button", { name: "Choose files to import" })).toBeTruthy();
    expect(await runtime.store.listDocuments()).toEqual([]);
  });

  it("shares a collection export as a .fortress zip, and shares the original file", async () => {
    const { files } = await mount(<LibraryScreen />);
    await openIdentity();
    files.next = [text("glacier.md", NOTES)];
    await fireEvent.press(await screen.findByRole("button", { name: "Choose files to import" }));
    await screen.findByText("Finished 1 file.");

    await press("Export collection");
    await waitFor(() => expect(files.shared.length).toBe(1));
    const shared = files.shared[0]!;
    expect(shared.name).toMatch(/^Fortress-Identity-\d{4}-\d{2}-\d{2}\.fortress$/);
    expect(shared.mediaType).toBe("application/zip");
    const bundle = unzipBundle(shared.bytes);
    expect(Object.keys(bundle)).toEqual(expect.arrayContaining(["manifest.json", "data/documents.jsonl"]));

    await press("Inspect Glacier notes");
    await fireEvent.press(await screen.findByRole("button", { name: "Share original" }));
    await waitFor(() => expect(files.shared.length).toBe(2));
    expect(files.shared[1]).toMatchObject({ name: "glacier.md", mediaType: "text/markdown" });
    expect(new TextDecoder().decode(files.shared[1]!.bytes)).toBe(NOTES);
  });

  it("does nothing when the picker is cancelled", async () => {
    const { files, runtime } = await mount(<LibraryScreen />);
    files.next = null;
    await fireEvent.press(await screen.findByRole("button", { name: "Choose files to import" }));
    expect(files.picks.length).toBe(1);
    expect(screen.queryByLabelText("Processing status")).toBeNull();
    expect(await runtime.store.listDocuments()).toEqual([]);
  });
});
