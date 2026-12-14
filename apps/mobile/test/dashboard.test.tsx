/* Dashboard on the iPhone (D9): first run, then with a provider, a memory and an export. */
import { describe, expect, it } from "@jest/globals";
import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { DashboardScreen } from "../src/views/Dashboard.tsx";
import { mount } from "./harness.tsx";

describe("Dashboard (iPhone)", () => {
  it("first run: says no provider is on, and shows the switches off and no export", async () => {
    await mount(<DashboardScreen />);
    const attention = await screen.findByLabelText("Needs attention");
    expect(await within(attention).findByLabelText("No model provider is switched on, so the Fortress cannot answer.")).toBeTruthy();
    const network = within(screen.getByLabelText("Network"));
    expect(network.getAllByText("Off")).toHaveLength(2);
    expect(within(screen.getByLabelText("Backup")).getByText("Never")).toBeTruthy();
    expect(within(screen.getByLabelText("Storage")).getByText("On this iPhone, in the app's private storage")).toBeTruthy();
  });

  it("shows the provider, counts and the last export after Check again", async () => {
    const { runtime } = await mount(<DashboardScreen />, {
      seed: async (rt) => {
        await rt.saveProvider({ kind: "mock", display_name: "Test provider (not AI)", endpoint: "", enabled: true, options: {} });
        await rt.memories.addStated("I prefer metric units", "preferences");
      },
    });
    const model = await screen.findByLabelText("Model Test provider (not AI)");
    await waitFor(() => expect(within(model).getByText("Available · 1 model")).toBeTruthy());
    expect(within(model).getByText("On this iPhone")).toBeTruthy();
    expect(within(screen.getByLabelText("Storage")).getByText("1 confirmed, 0 to review, 0 archived")).toBeTruthy();
    expect(screen.getByLabelText("Nothing has been exported yet. An export is your own copy of everything.")).toBeTruthy();

    await runtime.exportBundle();
    fireEvent.press(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByText("Nothing needs your attention.", {}, { timeout: 5000 })).toBeTruthy();
    expect(within(screen.getByLabelText("Backup")).getByText(/\(today\)$/)).toBeTruthy();
  });
});
