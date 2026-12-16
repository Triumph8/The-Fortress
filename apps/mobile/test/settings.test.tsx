import { describe, expect, it } from "@jest/globals";
import { NETWORK_SETTINGS } from "@fortress/core";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { SettingsScreen } from "../src/views/Settings.tsx";
import { json, mount } from "./harness.tsx";

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole("button", { name }));
const models = { data: [{ id: "qwen3-4b" }] };

async function addServer(address: string) {
  await press("Add a model server…");
  await fireEvent.changeText(screen.getByLabelText("Address"), address);
  await press("Add server");
}

describe("Settings (iPhone)", () => {
  it("starts with every network switch off and saves a change", async () => {
    const { store } = await mount(<SettingsScreen />);
    const lan = await screen.findByLabelText("Local network");
    expect(lan.props.value).toBe(false);
    expect(screen.getByLabelText("Internet").props.value).toBe(false);
    await fireEvent(lan, "valueChange", true);
    expect((await store.getSettings())[NETWORK_SETTINGS.localNetwork]).toBe(true);
  });

  it("an LM Studio server on the network is blocked and audited until Local network is on", async () => {
    const { transport, store } = await mount(<SettingsScreen />, { transport: async () => json(200, models) as never });
    await addServer("http://192.168.1.20:1234/v1");
    expect(await screen.findByText("Blocked by your network settings")).toBeTruthy();
    expect(transport).not.toHaveBeenCalled();
    expect(await screen.findByText(/Blocked GET http:\/\/192\.168\.1\.20:1234\/v1\/models/)).toBeTruthy();

    await fireEvent(screen.getByLabelText("Local network"), "valueChange", true);
    expect(await screen.findByText("Available · 1 model")).toBeTruthy();
    expect(screen.getByText(/qwen3-4b/)).toBeTruthy();
    expect(transport).toHaveBeenCalled();
    const [url, init] = transport.mock.calls[0]!;
    expect(url).toBe("http://192.168.1.20:1234/v1/models");
    expect(init).toMatchObject({ credentials: "omit", redirect: "error" });
    expect((await store.listAudit(10)).some((e) => (e.detail as { outcome?: string }).outcome === "sent")).toBe(true);
  });

  it("refuses an address that is not a full http(s) URL", async () => {
    const { runtime } = await mount(<SettingsScreen />);
    await addServer("192.168.1.20:1234");
    expect(await screen.findByText("Enter a full http:// or https:// address.")).toBeTruthy();
    expect(await runtime.store.listProviderConfigs()).toEqual([]);
  });

  it("adds the test provider as the default, and removes a provider only after asking", async () => {
    const { runtime } = await mount(<SettingsScreen />);
    await press("Add test provider");
    expect(await screen.findByText("Test provider (not AI)")).toBeTruthy();
    const [p] = await runtime.store.listProviderConfigs();
    expect((await runtime.settings()).default_provider_id).toBe(p!.id);
    await press("Remove…");
    expect(await runtime.store.listProviderConfigs()).toHaveLength(1);
    await act(async () => press("Remove Test provider (not AI)"));
    await waitFor(async () => expect(await runtime.store.listProviderConfigs()).toEqual([]));
    expect((await runtime.settings()).default_provider_id).toBeNull();
  });

  it("This build reports the live database's SQLite version and that full-text search works", async () => {
    await mount(<SettingsScreen focus="build" />);
    expect(await screen.findByText("This build")).toBeTruthy();
    expect(await screen.findByText(/^3\.\d+\.\d+$/)).toBeTruthy();
    expect(screen.getByText("works")).toBeTruthy();
    expect(screen.getByText("built into the engine")).toBeTruthy();
  });
});

describe("Audit log (T14)", () => {
  it("shows a redirected download hop as redirected, with where it went, not as a failure", async () => {
    await mount(<SettingsScreen />, {
      seed: async (r) => {
        await r.audit("egress", { url: "https://huggingface.co/m/resolve/abc/model.safetensors", method: "GET", purpose: "mlx:download", locality: "internet", outcome: "redirected", status: 302, to: "https://cas-bridge.xethub.hf.co/x" });
        await r.audit("egress", { url: "https://cas-bridge.xethub.hf.co/x", method: "GET", purpose: "mlx:download", locality: "internet", outcome: "sent", status: 200 });
      },
    });
    expect(await screen.findByText("Redirected GET https://huggingface.co/m/resolve/abc/model.safetensors → https://cas-bridge.xethub.hf.co/x (mlx:download, 302)")).toBeTruthy();
    expect(screen.getByText("Sent GET https://cas-bridge.xethub.hf.co/x (mlx:download, 200)")).toBeTruthy();
    expect(screen.queryByText(/^Failed GET/)).toBeNull();
  });
});

describe("Clearing the audit log", () => {
  it("asks first, keeps the last export's record, and leaves one entry saying it was cleared", async () => {
    const { runtime } = await mount(<SettingsScreen />, {
      seed: async (r) => {
        await r.audit("egress", { url: "https://huggingface.co/a", method: "GET", purpose: "mlx:download", locality: "internet", outcome: "sent", status: 200 });
        await r.audit("data", { action: "export", counts: {} });
        await r.audit("egress", { url: "https://huggingface.co/b", method: "GET", purpose: "mlx:download", locality: "internet", outcome: "sent", status: 200 });
      },
    });
    await fireEvent.press(await screen.findByRole("button", { name: "Clear audit log" }));
    expect(screen.getByText(/^Clear the audit log\? Deletes every entry except the record of your last export/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
    expect(await runtime.store.listAudit(50)).toHaveLength(3);

    await fireEvent.press(screen.getByRole("button", { name: "Clear audit log" }));
    await fireEvent.press(screen.getByRole("button", { name: "Clear audit log" }));
    expect(await screen.findByText("Audit log cleared: 2 entries deleted.")).toBeTruthy();
    const left = await runtime.store.listAudit(50);
    expect(left.map((e) => e.detail.action)).toEqual(["audit-cleared", "export"]);
    expect(left[0]!.detail.removed).toBe(2);
    expect(await screen.findByText("Audit log cleared by you (2 entries deleted; the last export's record was kept)")).toBeTruthy();
    expect((await runtime.store.stats()).lastExport).not.toBeNull();
  });
});
