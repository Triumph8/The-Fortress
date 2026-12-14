import { INITIAL_COLLECTIONS } from "@fortress/core";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mountApp } from "./harness.tsx";

const md = (name: string, text: string) => new File([text], name, { type: "text/markdown" });
const NOTES = "# Water\n\nBoil water for one minute to make it safe.\n\n## Fire\n\nA bow drill needs a dry spindle and a notched board.";

async function importInto(collection: string, files: File[]) {
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${collection}`) }));
  fireEvent.change(screen.getByLabelText("Choose files to import"), { target: { files } });
  await screen.findByText(new RegExp(`Finished ${files.length} file`));
}

describe("Library (knowledge architecture)", () => {
  it("starts with the ten initial collections", async () => {
    await mountApp({ hash: "#library" });
    const list = await screen.findByRole("heading", { name: "Collections" });
    const panel = list.closest("section")!;
    await waitFor(() => expect(within(panel).getAllByRole("listitem")).toHaveLength(10));
    for (const c of INITIAL_COLLECTIONS) expect(within(panel).getByText(c.name)).toBeTruthy();
  });

  it("imports, reports status, refuses unsupported files clearly, and searches offline with citations", async () => {
    const { store, fetchSpy } = await mountApp({ hash: "#library" });
    await importInto("Survival and Practical Skills", [md("field-notes.md", NOTES), new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0])], "old.doc")]);
    const status = screen.getByLabelText("Processing status");
    expect(within(status).getByText("Indexed")).toBeTruthy();
    expect(within(status).getByText("Not imported")).toBeTruthy();
    expect(status.textContent).toMatch(/old\.doc.*Old Word documents \(\.doc\) are not supported/s);
    expect((await store.listDocuments()).map((d) => d.original_filename)).toEqual(["field-notes.md"]); // nothing stored for the refused file

    fireEvent.change(screen.getByLabelText("Search words"), { target: { value: "bow drill" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    const results = await screen.findByLabelText("Search results");
    expect(results.textContent).toContain("keyword search");
    expect(results.textContent).toContain("Semantic search unavailable: No embedding model is configured.");
    expect(within(results).getByRole("button", { name: "Water, § Fire" })).toBeTruthy();
    expect(results.querySelector(".passage")!.textContent).toContain("A bow drill needs a dry spindle");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps collections isolated in search", async () => {
    await mountApp({ hash: "#library" });
    await importInto("Recipes and Household", [md("bread.md", "# Bread\n\nKnead the dough for ten minutes.")]);
    fireEvent.change(screen.getByLabelText("Search words"), { target: { value: "dough" } });
    fireEvent.change(screen.getByLabelText("Search in"), { target: { value: (await screen.findAllByRole("option", { name: "Fitness and Martial Arts" }))[0]!.getAttribute("value") } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect((await screen.findByLabelText("Search results")).textContent).toContain("0 passages found");
    fireEvent.change(screen.getByLabelText("Search in"), { target: { value: "all" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(screen.getByLabelText("Search results").textContent).toContain("1 passage found"));
  });

  it("inspects a source, corrects metadata, adds a labelled note, and deletion removes its index entries", async () => {
    const { store } = await mountApp({ hash: "#library" });
    await importInto("Survival and Practical Skills", [md("field-notes.md", NOTES)]);
    fireEvent.click(within(screen.getByLabelText("Processing status")).getByRole("button", { name: "Inspect" }));
    await screen.findByLabelText("Source metadata");
    expect(screen.getByText(/Boil water for one minute/, { selector: ".passage" })).toBeTruthy();

    const form = screen.getByLabelText("Source metadata");
    fireEvent.change(within(form).getByLabelText("Author"), { target: { value: "Field Team" } });
    fireEvent.change(within(form).getByLabelText(/Copyright/), { target: { value: "Personal notes" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save details" }));
    await screen.findByText("Saved.");
    const [doc] = await store.listDocuments();
    expect(doc).toMatchObject({ author: "Field Team", usage_notes: "Personal notes", title: "Water" });

    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "summary" } });
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Covers water and fire basics." } });
    fireEvent.click(screen.getByRole("button", { name: "Add note" }));
    expect(await screen.findByText("Summary of the source")).toBeTruthy();
    expect((await store.listSourceNotes(doc!.id))[0]).toMatchObject({ kind: "summary", author: "user" });

    expect(await (store as unknown as { keywordIndexCount(id?: string): Promise<number> }).keywordIndexCount(doc!.id)).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Delete…" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete permanently" }));
    await waitFor(async () => expect(await store.listDocuments()).toEqual([]));
    expect(await (store as unknown as { keywordIndexCount(id?: string): Promise<number> }).keywordIndexCount()).toBe(0);
    expect(await store.listMemories()).toEqual([]); // importing never created memories
  });

  it("creates, renames and deletes a collection", async () => {
    const { store } = await mountApp({ hash: "#library" });
    fireEvent.change(await screen.findByLabelText("New collection"), { target: { value: "Field Manuals" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await screen.findByRole("heading", { name: "Field Manuals" });
    fireEvent.click(screen.getByRole("button", { name: "Rename / edit" }));
    const edit = await screen.findByLabelText("Edit collection"); // rendered after the click's update
    fireEvent.change(within(edit).getByLabelText("Name"), { target: { value: "Manuals" } });
    fireEvent.click(within(edit).getByRole("button", { name: "Save" }));
    await screen.findByRole("heading", { name: "Manuals" });
    fireEvent.click(screen.getByRole("button", { name: "Delete…" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete permanently" }));
    await waitFor(async () => expect((await store.listCollections()).map((c) => c.name)).not.toContain("Manuals"));
    expect(await store.listCollections()).toHaveLength(10);
  });
});

describe("Command with the library", () => {
  it("shows the passages used for a reply as quoted sources, separate from the reply", async () => {
    const { runtime, fetchSpy } = await mountApp({
      seed: async (rt) => {
        const c = await rt.saveProvider({ kind: "mock", display_name: "Test provider (not AI)", endpoint: "", enabled: true, options: {} });
        await rt.store.setSetting("default_provider_id", c.id);
        const [col] = await rt.store.listCollections();
        await rt.knowledge.importFile(col!.id, { name: "charter.md", bytes: new Uint8Array(new TextEncoder().encode("# Charter\n\nThe Fortress keeps your data on your device.")), mediaType: "text/markdown" });
      },
    });
    fireEvent.change(await screen.findByLabelText("Library"), { target: { value: "all" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Where is my data kept?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const sources = await screen.findByLabelText("Sources", { selector: "details" });
    expect(sources.closest(".msg.assistant")).toBeTruthy();
    expect(sources.textContent).toContain("Sources from your library · 1 passage");
    expect(sources.textContent).toContain("Charter");
    expect(document.querySelector(".msg.assistant .body")!.textContent).not.toContain("Fortress keeps your data"); // the reply is the model's, not the quote
    const [c] = await runtime.store.listConversations();
    expect((await runtime.store.getConversationSettings(c!.id)).knowledge_mode).toBe("all");
    expect(await runtime.store.listRetrievalEvents({ conversationId: c!.id })).toHaveLength(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
