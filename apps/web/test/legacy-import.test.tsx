import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DEFAULT_PERSONALITY_DOCUMENT, exportPersonality } from "@fortress/core";
import { mountApp } from "./harness.tsx";

const FIXTURE = readFileSync(join(import.meta.dirname, "../../../packages/core/test/fixtures/legacy-v0.2.0-export.json"));

describe("importing an export from the old Python app (M1)", () => {
  it("previews the conversion with its notes, imports everything, and a second import adds nothing", async () => {
    const { store, runtime, fetchSpy } = await mountApp({ hash: "#/settings" });
    const input = await screen.findByLabelText("Import file");
    const importOnce = async () => {
      fireEvent.change(input, { target: { files: [new File([FIXTURE], "fortress-export-20261213.json", { type: "application/json" })] } });
      const preview = await screen.findByLabelText("Import preview");
      expect(preview.textContent).toContain("is an export from The Fortress v0.2.0. It converts to 1 conversation, 2 messages, 4 memories, 3 providers, 2 settings, 3 personalities");
      expect(preview.textContent).toContain("plus 1 knowledge note for the library");
      expect(within(preview).getByLabelText("Conversion notes").textContent).toContain("1 inferred memory had lost its source message");
      fireEvent.click(within(preview).getByRole("button", { name: "Import" }));
      await waitFor(() => expect(screen.queryByLabelText("Import preview")).toBeNull());
    };

    await importOnce();
    expect(await screen.findByText(/1 of 1 old knowledge note added to the library/)).toBeTruthy();
    expect((await store.listConversations()).map((c) => c.title)).toEqual(["Cabin supplies — ‘winter’"]);
    expect(await store.listMemories()).toHaveLength(4);
    expect((await store.listPersonalities()).filter((p) => p.kind === "agent").map((p) => p.name).sort()).toEqual(["Archivist", "Fortress Core", "Quartermaster"]);
    expect((await runtime.settings()).user_display_name).toBe("Sample");
    expect((await store.listProviderConfigs()).every((p) => !p.enabled)).toBe(true);
    const col = await store.findCollectionByName("Imported from v0.2.0");
    const [doc] = await store.listDocuments(col!.id);
    expect(doc).toMatchObject({ title: "Water storage", status: "indexed" });
    const hits = await runtime.knowledge.search("food-grade containers", {}, 3);
    expect(hits.hits[0]!.citation).toBe("Water storage");

    await importOnce(); // same file again, "Keep mine"
    expect(await screen.findByText(/0 of 1 old knowledge note added to the library/)).toBeTruthy();
    expect(await store.listConversations()).toHaveLength(1);
    expect(await store.listMessages((await store.listConversations())[0]!.id)).toHaveLength(2);
    expect(await store.listMemories()).toHaveLength(4);
    expect(await store.listDocuments()).toHaveLength(1);
    expect(fetchSpy).not.toHaveBeenCalled();

    // the memory that lost its source waits in Memory, and is used only once stated as true
    location.hash = "#/memory";
    const review = (await screen.findByRole("heading", { name: /Waiting for your review/ })).closest("section")!;
    expect(review.textContent).toContain("Prefers metric units.");
    expect(review.textContent).toContain("Its source is unknown");
    fireEvent.click(within(review).getByRole("button", { name: "It is true: use it" }));
    await waitFor(async () => expect((await store.listMemories()).find((m) => m.content === "Prefers metric units.")).toMatchObject({ origin: "user_stated", review_status: "confirmed" }));
  });

  it("a JSON file that is not an old export is refused with a clear message", async () => {
    const { store } = await mountApp({ hash: "#/settings" });
    fireEvent.change(await screen.findByLabelText("Import file"), { target: { files: [new File(['{"hello": 1}'], "other.json")] } });
    expect(await screen.findByText("This JSON file is not an export from The Fortress v0.1 or v0.2.")).toBeTruthy();
    expect(await store.listConversations()).toEqual([]);
  });

  it("a personality file picked here says where it goes", async () => {
    const { store } = await mountApp({ hash: "#/settings" });
    const before = await store.listPersonalities();
    const text = exportPersonality("agent", { ...DEFAULT_PERSONALITY_DOCUMENT, name: "Chef" });
    fireEvent.change(await screen.findByLabelText("Import file"), { target: { files: [new File([text], "chef.personality.json")] } });
    expect(await screen.findByText("This is a personality file (Chef), not a data export. To add it, open Personality and choose Import a personality….")).toBeTruthy();
    expect(await store.listPersonalities()).toEqual(before);
  });
});
