/* Memory on the iPhone: add a stated memory in a scope, edit, archive and restore it, forget it only
   after asking, and the review queue for memories the user has not stated. */
import { describe, expect, it } from "@jest/globals";
import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { MemoryScreen } from "../src/views/Memory.tsx";
import { mount } from "./harness.tsx";

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole("button", { name }));

describe("Memory (iPhone)", () => {
  it("adds, edits, archives, restores and forgets a memory", async () => {
    const { runtime } = await mount(<MemoryScreen />);
    await fireEvent.changeText(await screen.findByLabelText("Fact or preference"), "I prefer metric units.");
    await fireEvent.press(screen.getByRole("radio", { name: "Preferences" }));
    await press("Remember");
    expect(await screen.findByText("Remembered.")).toBeTruthy();
    const prefs = within(screen.getByLabelText("Preferences memories"));
    expect(prefs.getByText("I prefer metric units.")).toBeTruthy();
    expect(prefs.getByText("stated by user")).toBeTruthy();
    expect((await runtime.store.listMemories())[0]).toMatchObject({ scope: "preference", origin: "user_stated" });

    await press("Edit I prefer metric units.");
    await fireEvent.changeText(screen.getByLabelText("Memory text"), "I prefer metric units and 24-hour time.");
    await press("Save");
    expect(await screen.findByText("I prefer metric units and 24-hour time.")).toBeTruthy();

    await press("Archive I prefer metric units and 24-hour time.");
    await waitFor(() => expect(screen.queryByText("I prefer metric units and 24-hour time.")).toBeNull());
    await fireEvent(screen.getByLabelText("Show archived"), "valueChange", true);
    expect(await screen.findByText("archived")).toBeTruthy();
    await press("Restore I prefer metric units and 24-hour time.");
    await waitFor(async () => expect((await runtime.store.listMemories())[0]?.status).toBe("active"));

    await press("Forget I prefer metric units and 24-hour time.");
    expect(screen.getByText(/cannot be brought back/)).toBeTruthy();
    await press("Cancel");
    expect((await runtime.store.listMemories()).length).toBe(1);
    await press("Forget I prefer metric units and 24-hour time.");
    await press("Forget permanently");
    expect(await screen.findByText("Forgotten permanently.")).toBeTruthy();
    expect(await runtime.store.listMemories()).toEqual([]);
  });

  it("asks where a project memory applies and keeps the text when refused", async () => {
    const { runtime } = await mount(<MemoryScreen />);
    await fireEvent.changeText(await screen.findByLabelText("Fact or preference"), "Deadline is Friday.");
    await fireEvent.press(screen.getByRole("radio", { name: "Project" }));
    await press("Remember");
    expect(await screen.findByText("Choose where this memory applies (a conversation, agent or project).")).toBeTruthy();
    expect(screen.getByLabelText("Fact or preference").props.value).toBe("Deadline is Friday.");
    await fireEvent.changeText(screen.getByLabelText("Project name"), "Glacier");
    await press("Remember");
    expect(await within(await screen.findByLabelText("Project memories")).findByText("Deadline is Friday.")).toBeTruthy();
    expect((await runtime.store.listMemories())[0]).toMatchObject({ scope: "project", project: "Glacier" });
  });

  it("an unverified memory waits for review and is used only once stated as true", async () => {
    const { runtime } = await mount(<MemoryScreen />, { seed: (r) => r.memories.addUnverified("The user lives near a glacier.") });
    const queue = within(await screen.findByLabelText("Waiting for your review"));
    expect(queue.getByText("The user lives near a glacier.")).toBeTruthy();
    expect(queue.getByText(/Its source is unknown/)).toBeTruthy();
    await fireEvent.press(queue.getByRole("button", { name: "It is true: use it" }));
    expect(await screen.findByText("Saved as stated by you.")).toBeTruthy();
    expect((await runtime.store.listMemories())[0]).toMatchObject({ origin: "user_stated", review_status: "confirmed" });
  });
});
