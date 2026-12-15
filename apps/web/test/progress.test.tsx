/* Progress in the browser (D10): hidden from the navigation until switched on; a track, skill and
   quest the user adds count at once; Done adds the quest's XP; the System session toggle appears in
   Command only while progress tracking is on. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mountApp } from "./harness.tsx";

describe("Progress (web)", () => {
  it("off by default, then records a track, skill and quest; Done adds XP; Command offers a System session", async () => {
    const { runtime } = await mountApp({ hash: "#/progress" });
    const nav = screen.getByRole("navigation");
    expect(await screen.findByText(/It stays off until you switch it on/)).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: /Use progress tracking/ }));
    expect(await screen.findByText("Progress is on.")).toBeTruthy();
    expect(within(nav).getByText("Progress")).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText("Fitness"), { target: { value: "Fitness" } });
    fireEvent.click(screen.getByRole("button", { name: "Add track" }));
    expect(await screen.findByText("Track added.")).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("Running"), { target: { value: "Running" } });
    fireEvent.change(screen.getByPlaceholderText("optional, 1 = beginner"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Add skill" }));
    expect(await screen.findByText("Skill added.")).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("Run 3 km"), { target: { value: "Run 3 km" } });
    fireEvent.change(screen.getByPlaceholderText("3 km without stopping"), { target: { value: "3 km without stopping" } });
    fireEvent.click(screen.getByRole("button", { name: "Add quest" }));
    expect(await screen.findByText("Quest added.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText("Done: +25 XP.")).toBeTruthy();
    expect(screen.getByText(/Overall level 2/, { selector: "strong" })).toBeTruthy();
    expect(screen.getByText(/125 XP/)).toBeTruthy();
    expect((await runtime.progression.data()).entries.map((e) => e.kind)).toEqual(["assessment", "completion"]);

    location.hash = "#/command";
    const start = await screen.findByRole("button", { name: "Start System session" });
    expect(start.getAttribute("aria-pressed")).toBe("false");
  });

  it("the System session toggle is absent while progress tracking is off", async () => {
    await mountApp({ hash: "#/command" });
    await screen.findByRole("button", { name: /Send/i });
    expect(screen.queryByRole("button", { name: /System session/ })).toBeNull();
    expect(within(screen.getByRole("navigation")).queryByText("Progress")).toBeNull();
    await waitFor(() => expect(screen.queryByText("Progress is on.")).toBeNull());
  });
});
