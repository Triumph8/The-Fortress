/* Dashboard (D9): what it shows on first run and once there is data, without touching the network. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mountApp } from "./harness.tsx";

const row = (section: HTMLElement, label: string) => within(section).getByText(label).closest("li")!.textContent;

describe("Dashboard", () => {
  it("first run: no provider is the one thing that needs attention; everything is off and empty", async () => {
    const { fetchSpy } = await mountApp({ hash: "#/dashboard" });
    const attention = await screen.findByRole("region", { name: "Needs attention" });
    expect(await within(attention).findByText("No model provider is switched on, so the Fortress cannot answer.")).toBeTruthy();
    expect(within(attention).getAllByRole("listitem")).toHaveLength(1);
    const network = screen.getByRole("region", { name: "Network" });
    expect(row(network, "Local network")).toBe("Local networkOff");
    expect(row(network, "Internet")).toBe("InternetOff");
    expect(row(screen.getByRole("region", { name: "Backup" }), "Last full export")).toBe("Last full exportNever");
    expect(row(screen.getByRole("region", { name: "Storage" }), "Where")).toBe("WhereSaved in this browser");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("shows providers, counts and the last export, and Check again refreshes", async () => {
    const { runtime } = await mountApp({
      hash: "#/dashboard",
      seed: async (rt) => {
        await rt.saveProvider({ kind: "mock", display_name: "Test provider (not AI)", endpoint: "", enabled: true, options: {} });
        await rt.memories.addStated("I prefer metric units", "preferences");
      },
    });
    const models = await screen.findByRole("region", { name: "Models" });
    await waitFor(() => expect(row(models, "Test provider (not AI)")).toContain("Available · 1 model"));
    expect(row(models, "Test provider (not AI)")).toContain("On this device");
    const attention = screen.getByRole("region", { name: "Needs attention" });
    expect(within(attention).getByText("Nothing has been exported yet. An export is your own copy of everything.")).toBeTruthy();
    expect(row(screen.getByRole("region", { name: "Storage" }), "Memories")).toBe("Memories1 confirmed, 0 to review, 0 archived");

    await runtime.exportBundle();
    fireEvent.click(within(attention).getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(row(screen.getByRole("region", { name: "Backup" }), "Last full export")).toMatch(/\(today\)$/));
    expect(within(screen.getByRole("region", { name: "Needs attention" })).getByText("Nothing needs your attention.")).toBeTruthy();
  });
});
