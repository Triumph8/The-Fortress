/* Your data on the iPhone (Settings): export everything through the (scripted) share sheet, import
   the file back after a preview, refuse a damaged file without changing anything, import an export
   from the old Python app, and erase everything only after typing "delete". No network is used. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@jest/globals";
import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { DEFAULT_PERSONALITY_DOCUMENT, exportPersonality } from "@fortress/core";
import { SettingsScreen } from "../src/views/Settings.tsx";
import { mount } from "./harness.tsx";

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole("button", { name }));
const LEGACY = new Uint8Array(readFileSync(join(__dirname, "../../../packages/core/test/fixtures/legacy-v0.2.0-export.json")));

describe("Your data (iPhone)", () => {
  it("exports everything, imports it back after a preview, and skips what already exists", async () => {
    const { files, runtime, transport } = await mount(<SettingsScreen />, {
      seed: async (r) => {
        const c = await r.conversations.create();
        await r.conversations.rename(c.id, "Ice caves");
        await r.memories.addStated("I prefer metric units.");
      },
    });
    await fireEvent.press(await screen.findByRole("button", { name: "Export everything" }));
    expect(await screen.findByText("Export created.")).toBeTruthy();
    const shared = files.shared[0]!;
    expect(shared.name).toMatch(/^fortress-\d{4}-\d{2}-\d{2}\.fortress$/);
    expect(shared.mediaType).toBe("application/zip");
    expect((await runtime.store.listAudit(5)).some((e) => (e.detail as { action?: string }).action === "export")).toBe(true);

    files.next = [{ name: shared.name, bytes: shared.bytes, mediaType: "application/zip" }];
    await press("Import a file…");
    const preview = within(await screen.findByLabelText("Import preview"));
    expect(preview.getByText(/contains 1 conversation, 1 memory, .*10 collections/)).toBeTruthy();
    await fireEvent.press(preview.getByRole("button", { name: "Import" }));
    const result = await screen.findByLabelText("Import result");
    expect(result.props.children).toMatch(/conversations 0 new, 0 replaced, 1 skipped/);
    expect(await runtime.store.listConversations()).toHaveLength(1);
    expect(transport).not.toHaveBeenCalled();
  });

  it("refuses a damaged file and changes nothing", async () => {
    const { files, runtime } = await mount(<SettingsScreen />);
    files.next = [{ name: "broken.fortress", bytes: new Uint8Array([0x50, 0x4b, 1, 2, 3]), mediaType: "application/zip" }];
    await fireEvent.press(await screen.findByRole("button", { name: "Import a file…" }));
    expect(await screen.findByText(/^This is not a Fortress export \(\.fortress\) file\. Only files made with Settings/)).toBeTruthy();
    expect(screen.queryByLabelText("Import preview")).toBeNull();
    expect(await runtime.store.listConversations()).toEqual([]);
  });

  it("imports an export from the old Python app, with its knowledge note in the library", async () => {
    const { files, runtime } = await mount(<SettingsScreen />);
    files.next = [{ name: "fortress-export-20261213.json", bytes: LEGACY, mediaType: "application/json" }];
    await fireEvent.press(await screen.findByRole("button", { name: "Import a file…" }));
    const preview = within(await screen.findByLabelText("Import preview"));
    expect(preview.getByText(/is an export from The Fortress v0\.2\.0\. It converts to 1 conversation, 2 messages, 4 memories/)).toBeTruthy();
    expect(preview.getByText(/plus 1 knowledge note for the library/)).toBeTruthy();
    expect(preview.getByText(/1 inferred memory had lost its source message/)).toBeTruthy();
    await fireEvent.press(preview.getByRole("button", { name: "Import" }));
    expect(await screen.findByText(/1 of 1 old knowledge note added to the library/)).toBeTruthy();
    expect((await runtime.store.listProviderConfigs()).every((p) => !p.enabled)).toBe(true);
    const col = await runtime.store.findCollectionByName("Imported from v0.2.0");
    expect((await runtime.store.listDocuments(col!.id))[0]).toMatchObject({ title: "Water storage", status: "indexed" });
  });

  it("a personality file picked here says where it goes, and changes nothing", async () => {
    const { files, runtime } = await mount(<SettingsScreen />);
    const before = await runtime.store.listPersonalities();
    const doc = { ...DEFAULT_PERSONALITY_DOCUMENT, name: "The Fortress" };
    files.next = [{ name: "The Fortress (fused).personality.json", bytes: new TextEncoder().encode(exportPersonality("core", doc)), mediaType: "application/json" }];
    await fireEvent.press(await screen.findByRole("button", { name: "Import a file…" }));
    expect(await screen.findByText("This is a personality file (The Fortress), not a data export. To use it, open Personality, open The Fortress and tap Load a new version from file…, or tap Import a personality… to add it separately.")).toBeTruthy();
    expect(screen.queryByLabelText("Import preview")).toBeNull();
    expect(await runtime.store.listPersonalities()).toEqual(before);
  });

  it("deletes everything only after typing delete, then starts fresh", async () => {
    const { runtime } = await mount(<SettingsScreen />, { seed: (r) => r.memories.addStated("Keep me safe.") });
    await fireEvent.press(await screen.findByRole("button", { name: "Delete all data…" }));
    const wipe = screen.getByRole("button", { name: "Delete everything" });
    expect(wipe.props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(wipe);
    expect(await runtime.store.listMemories()).toHaveLength(1);

    await fireEvent.changeText(screen.getByLabelText("Type delete to confirm"), "delete");
    await press("Delete everything");
    expect(await screen.findByText("All data was deleted.")).toBeTruthy();
    expect(await runtime.store.listMemories()).toEqual([]);
    // fresh start: the default personality and the library's collections are back
    await waitFor(async () => expect((await runtime.store.listCollections()).length).toBe(10));
    expect((await runtime.store.listPersonalities()).some((p) => p.kind === "core")).toBe(true);
  });
});
