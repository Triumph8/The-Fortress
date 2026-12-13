import { DEFAULT_PERSONALITY_ID } from "@fortress/core";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mountApp } from "./harness.tsx";

describe("Personality configuration", () => {
  it("edits the core identity as a new version without touching any provider", async () => {
    const { store, runtime } = await mountApp({
      hash: "#personality",
      seed: async (rt) => void (await rt.saveProvider({ kind: "mock", display_name: "Test", endpoint: "", enabled: true, options: {} })),
    });
    const providersBefore = await store.listProviderConfigs();
    const editor = await screen.findByLabelText("Personality editor");
    expect(screen.getByLabelText("Fixed rules").textContent).toContain("You do not claim to be conscious");

    fireEvent.change(within(editor).getByLabelText("Core identity"), { target: { value: "You are the Fortress, a calm steward." } });
    fireEvent.change(within(editor).getByLabelText(/Your preferences/), { target: { value: "Use metric units.\n\nKeep it brief." } });
    fireEvent.change(within(editor).getByLabelText(/Version note/), { target: { value: "Shorter identity" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Save as version 2" }));
    await screen.findByText(/Saved as a new version/);

    const { document } = await runtime.personalities.load(DEFAULT_PERSONALITY_ID);
    expect(document.identity).toBe("You are the Fortress, a calm steward.");
    expect(document.preferences).toEqual(["Use metric units.", "Keep it brief."]);
    expect(await store.listProviderConfigs()).toEqual(providersBefore);
    const history = screen.getByLabelText("Version history");
    expect(within(history).getAllByRole("listitem")).toHaveLength(2);

    fireEvent.click(within(history).getByRole("button", { name: "Restore" }));
    await screen.findByText("Version 1 restored as a new version.");
    expect((await runtime.personalities.load(DEFAULT_PERSONALITY_ID)).document.identity).not.toBe("You are the Fortress, a calm steward.");
    expect(await store.listPersonalityVersions(DEFAULT_PERSONALITY_ID)).toHaveLength(3);
  });

  it("creates an agent that inherits the core identity and can be chosen in Command", async () => {
    const { runtime } = await mountApp({ hash: "#personality" });
    fireEvent.change(await screen.findByLabelText("New agent"), { target: { value: "Quartermaster" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await screen.findByText(/Agent · inherits the core identity/);
    const editor = screen.getByLabelText("Personality editor");
    fireEvent.change(within(editor).getByLabelText("Role"), { target: { value: "Track supplies and stock levels." } });
    fireEvent.click(within(editor).getByRole("button", { name: /Save as version/ }));
    await screen.findByText(/Saved as a new version/);

    const agent = (await runtime.store.listPersonalities()).find((p) => p.kind === "agent")!;
    const persona = await runtime.personalities.compose(null, agent.id, null);
    expect(persona.system_prompt).toContain("Fortress"); // core identity inherited
    expect(persona.agentInstructions).toContain("Track supplies and stock levels.");

    location.hash = "#command";
    await screen.findByRole("option", { name: "Quartermaster" });
    fireEvent.change(screen.getByLabelText("Agent"), { target: { value: agent.id } });
    expect((screen.getByLabelText("Agent") as HTMLSelectElement).value).toBe(agent.id);
  });

  it("exports a personality file that imports back as a new personality", async () => {
    const { runtime } = await mountApp({ hash: "#personality" });
    const doc = (await runtime.personalities.load(DEFAULT_PERSONALITY_ID)).document;
    const { exportPersonality } = await import("@fortress/core");
    const file = new File([exportPersonality("core", { ...doc, name: "Fortress (field)" })], "field.personality.json", { type: "application/json" });
    fireEvent.change(await screen.findByLabelText("Import personality file"), { target: { files: [file] } });
    await screen.findByText("Imported as a new personality.");
    expect((await runtime.store.listPersonalities()).map((p) => p.name)).toContain("Fortress (field)");
  });
});

describe("Memory management", () => {
  it("adds memories by scope, keeps project memories scoped, archives and forgets", async () => {
    const { store } = await mountApp({ hash: "#memory" });
    await screen.findByText(/importing a document never creates a memory/);
    fireEvent.change(screen.getByLabelText("Fact or preference"), { target: { value: "I train on Tuesdays." } });
    fireEvent.click(screen.getByRole("button", { name: "Remember" }));
    await screen.findByText("Remembered.");

    fireEvent.change(screen.getByLabelText("Applies to"), { target: { value: "project" } });
    fireEvent.change(screen.getByLabelText("Fact or preference"), { target: { value: "The cabin roof is metal." } });
    fireEvent.click(screen.getByRole("button", { name: "Remember" }));
    expect(await screen.findByText(/Choose where this memory applies/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "Cabin" } });
    fireEvent.click(screen.getByRole("button", { name: "Remember" }));
    await waitFor(async () => expect(await store.listMemories()).toHaveLength(2));
    const project = (await store.listMemories()).find((m) => m.scope === "project")!;
    expect(project.project).toBe("Cabin");
    expect(screen.getByText("Project: Cabin")).toBeTruthy();

    const longTerm = screen.getByRole("heading", { name: /Long-term/ }).closest("section")!;
    fireEvent.click(within(longTerm).getByRole("button", { name: "Archive" }));
    await waitFor(async () => expect((await store.listMemories()).find((m) => m.scope === "long_term")!.status).toBe("archived"));
    fireEvent.click(screen.getByLabelText("Show archived"));
    fireEvent.click(await within(longTerm).findByRole("button", { name: "Forget…" }));
    fireEvent.click(within(longTerm).getByRole("button", { name: "Forget permanently" }));
    await waitFor(async () => expect(await store.listMemories()).toHaveLength(1));
  });
});
