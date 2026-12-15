/* Progress on the iPhone (D10): off until switched on; the user's own track, skill and quest count
   at once and Done adds the quest's XP; the System's proposals wait for review; deleting asks first. */
import { describe, expect, it } from "@jest/globals";
import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { ProgressScreen } from "../src/views/Progress.tsx";
import { mount } from "./harness.tsx";

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole("button", { name }));

describe("Progress (iPhone)", () => {
  it("is off until switched on, then records a track, a skill with a level and a quest, and Done adds XP", async () => {
    const { runtime } = await mount(<ProgressScreen />);
    expect(await screen.findByText(/It stays off until you switch it on/)).toBeTruthy();
    await fireEvent(screen.getByLabelText("Use progress tracking"), "valueChange", true);
    expect(await screen.findByText("Progress is on.")).toBeTruthy();
    expect((await runtime.settings())["progression.enabled"]).toBe(true);

    await fireEvent.changeText(screen.getByLabelText("Name"), "Fitness");
    await press("Add track");
    expect(await screen.findByText("Track added.")).toBeTruthy();

    await fireEvent.press(screen.getByRole("radio", { name: "Skill" }));
    await fireEvent.changeText(screen.getByLabelText("Name"), "Running");
    await fireEvent.changeText(screen.getByLabelText("Your level now"), "3");
    await press("Add skill");
    expect(await screen.findByText("Skill added.")).toBeTruthy();
    expect(screen.getByText("Running · level 3 · 0/300 XP")).toBeTruthy();

    await fireEvent.press(screen.getByRole("radio", { name: "Quest" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Running" }));
    await fireEvent.changeText(screen.getByLabelText("Quest title"), "Run 3 km");
    await fireEvent.changeText(screen.getByLabelText("Done when"), "3 km without stopping");
    await fireEvent.press(screen.getByRole("radio", { name: "3 · 50 XP" }));
    await press("Add quest");
    expect(await screen.findByText("Quest added.")).toBeTruthy();

    await press("Done: Run 3 km");
    expect(await screen.findByText("Done: +50 XP.")).toBeTruthy();
    expect(screen.getByText("Running · level 3 · 50/300 XP")).toBeTruthy();
    expect(screen.getByText("done today")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Done: Run 3 km" })).toBeNull();
  });

  it("the System's proposals wait for review; confirming counts them, rejecting does not", async () => {
    const { runtime } = await mount(<ProgressScreen />, {
      seed: async (r) => {
        await r.store.setSetting("progression.enabled", true);
        const { skill } = await r.progression.resolve("Cooking", "Knife skills");
        await r.progression.assess(skill!.id, 2, "Dices an onion slowly", "proposed");
        const other = await r.progression.resolve("Finance");
        await r.progression.logProgress(other.track.id, null, "Made a budget", 10, "proposed");
      },
    });
    const queue = within(await screen.findByLabelText("Waiting for your review"));
    expect(queue.getByText("Assessment: Knife skills at level 2 (100 XP): Dices an onion slowly")).toBeTruthy();
    await fireEvent.press(queue.getByRole("button", { name: "Confirm Assessment: Knife skills at level 2 (100 XP): Dices an onion slowly" }));
    await waitFor(() => expect(screen.getByText("Knife skills · level 2 · 0/200 XP")).toBeTruthy());

    await fireEvent.press(screen.getByRole("button", { name: "Reject New track: Finance" }));
    await waitFor(() => expect(screen.queryByLabelText("Waiting for your review")).toBeNull());
    const data = await runtime.progression.data();
    expect(data.entries.find((e) => e.note === "Made a budget")!.review_status).toBe("rejected");
    await press("Clear 2 rejected proposals");
    expect((await runtime.progression.data()).tracks.map((t) => t.name)).toEqual(["Cooking"]);
  });

  it("deleting a track asks first and removes its records", async () => {
    const { runtime } = await mount(<ProgressScreen />, {
      seed: async (r) => {
        await r.store.setSetting("progression.enabled", true);
        const t = await r.progression.addTrack("Social");
        await r.progression.addSkill(t.id, "Small talk", "", 2);
      },
    });
    await press(await screen.findByRole("button", { name: "Delete Social" }).then(() => "Delete Social"));
    expect(screen.getByText(/with its skills, quests and progress\? This cannot be undone\./)).toBeTruthy();
    await press("Cancel");
    expect((await runtime.progression.data()).tracks.length).toBe(1);
    await press("Delete Social");
    await press("Delete permanently");
    expect(await screen.findByText("Deleted.")).toBeTruthy();
    expect(await runtime.progression.data()).toEqual({ tracks: [], skills: [], quests: [], entries: [] });
  });
});
