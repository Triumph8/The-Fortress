/* Personality on the iPhone: edit and save a new version, the fixed rules shown and not editable,
   restore an earlier version, create an agent, export through the share sheet and import the file
   back through the picker, and delete only after asking. */
import { describe, expect, it } from "@jest/globals";
import { DEFAULT_PERSONALITY_ID, FIXED_GUARDRAILS } from "@fortress/core";
import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { PersonalityScreen } from "../src/views/Personality.tsx";
import { mount } from "./harness.tsx";

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole("button", { name }));

describe("Personality (iPhone)", () => {
  it("saves an edit as a new version and restores the earlier one", async () => {
    const { runtime } = await mount(<PersonalityScreen />);
    const identity = await screen.findByLabelText("Core identity");
    const before = identity.props.value as string;
    const rules = within(screen.getByLabelText("Fixed rules"));
    for (const g of FIXED_GUARDRAILS) expect(rules.getByText(new RegExp(g.slice(0, 30).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))).toBeTruthy();

    await fireEvent.changeText(identity, "A calm guardian of the ice library.");
    await fireEvent.changeText(screen.getByLabelText("Version note"), "Calmer");
    await press("Save as version 2");
    expect(await screen.findByText("Saved as a new version. The next reply uses it.")).toBeTruthy();
    expect((await runtime.personalities.load(DEFAULT_PERSONALITY_ID)).document.identity).toBe("A calm guardian of the ice library.");
    expect(within(screen.getByLabelText("Version history")).getByText(/Calmer/)).toBeTruthy();

    await press("Preview what the model receives");
    expect(screen.getByLabelText("Preview").props.children).toContain("A calm guardian of the ice library.");

    await press("Restore version 1");
    expect(await screen.findByText("Version 1 restored as a new version.")).toBeTruthy();
    expect((await runtime.personalities.load(DEFAULT_PERSONALITY_ID)).document.identity).toBe(before);
  });

  it("creates an agent, exports it, imports the file back and deletes only after asking", async () => {
    const { runtime, files } = await mount(<PersonalityScreen />);
    await fireEvent.changeText(await screen.findByLabelText("New agent"), "Archivist");
    await press("Create agent");
    expect(await screen.findByText("Agent created.")).toBeTruthy();
    expect(screen.getByText("Agent · inherits the core identity · version 1")).toBeTruthy();

    await press("Export Archivist");
    await waitFor(() => expect(files.shared.length).toBe(1));
    expect(files.shared[0]).toMatchObject({ name: "Archivist.personality.json", mediaType: "application/json" });

    files.next = [{ name: "Archivist.personality.json", bytes: files.shared[0]!.bytes, mediaType: "application/json" }];
    await press("Import a personality…");
    expect(await screen.findByText("Imported as a new personality.")).toBeTruthy();
    expect(files.picks.at(-1)).toEqual({ multiple: false, types: ["application/json"] });
    const agents = (await runtime.store.listPersonalities()).filter((p) => p.kind === "agent");
    expect(agents.map((a) => a.name)).toEqual(["Archivist", "Archivist"]);

    await press("Delete Archivist");
    expect(screen.getByText(/Its agent memories are deleted too\. This cannot be undone\./)).toBeTruthy();
    await press("Delete permanently");
    expect(await screen.findByText("Deleted.")).toBeTruthy();
    expect((await runtime.store.listPersonalities()).filter((p) => p.kind === "agent").length).toBe(1);
  });

  it("refuses a file that is not a personality export and changes nothing", async () => {
    const { runtime, files } = await mount(<PersonalityScreen />);
    const count = (await runtime.store.listPersonalities()).length;
    files.next = [{ name: "notes.json", bytes: new TextEncoder().encode("{\"hello\":1}"), mediaType: "application/json" }];
    await fireEvent.press(await screen.findByRole("button", { name: "Import a personality…" }));
    expect(await screen.findByText(/^This is not a Fortress personality file: /)).toBeTruthy();
    expect(screen.queryByText("Imported as a new personality.")).toBeNull();
    expect((await runtime.store.listPersonalities()).length).toBe(count);
  });
});
