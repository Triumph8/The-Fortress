/* Tools in the browser app (contracts/tools-spec.md), driven by the test provider's "/tool". */
import { DEFAULT_PERSONALITY_ID, parseToolRecord } from "@fortress/core";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mountApp } from "./harness.tsx";

const send = (text: string) => {
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
};
const reply = () => document.querySelector(".msg.assistant:not(.streaming) .body")?.textContent ?? "";

async function withTestProvider() {
  const m = await mountApp();
  const c = await m.runtime.saveProvider({ kind: "mock", display_name: "Test provider (not AI)", endpoint: "", enabled: true, options: {} });
  await m.runtime.store.setSetting("default_provider_id", c.id);
  await screen.findByText(/Everything stays on this device/);
  return m;
}

describe("Tools (browser app)", () => {
  it("an allowed call runs and is shown with its result", async () => {
    const { store } = await withTestProvider();
    send("/tool current_time");
    await waitFor(() => expect(reply()).toMatch(/^Test provider \(not AI\)\. current_time returned: "2026-/));
    const call = screen.getByLabelText("Tool Current time: ran");
    expect(call.querySelector("pre")!.textContent).toMatch(/^2026-12-13T10:00:00\.\d{3}Z$/);
    const [c] = await store.listConversations();
    expect((await store.listMessages(c!.id)).map((m) => m.role)).toEqual(["user", "tool", "assistant"]);
  });

  it("asks before a write; allowing it proposes a memory for review", async () => {
    const { store } = await withTestProvider();
    send('/tool remember {"content": "Grows tomatoes."}');
    const card = await screen.findByRole("alertdialog", { name: "Approve Propose a memory?" });
    expect(within(card).getByLabelText("Arguments").textContent).toContain('"content": "Grows tomatoes."');
    fireEvent.click(within(card).getByRole("button", { name: "Allow once" }));
    await waitFor(() => expect(reply()).toMatch(/remember returned: "Proposed\./));
    expect(await store.listMemories()).toMatchObject([{ content: "Grows tomatoes.", origin: "inferred", review_status: "pending" }]);
  });

  it("Stop while asking declines; nothing is deleted", async () => {
    const { runtime, store } = await withTestProvider();
    const mem = await runtime.memories.addStated("Owns a canoe.");
    send(`/tool forget_memory {"memory_id": "${mem.id}"}`);
    await screen.findByRole("alertdialog", { name: "Approve Delete a memory?" });
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: "Approve Delete a memory?" })).toBeNull());
    await waitFor(async () => {
      const [c] = await store.listConversations();
      const rec = (await store.listMessages(c!.id)).filter((m) => m.role === "tool").map((m) => parseToolRecord(m.content));
      expect(rec).toMatchObject([{ status: "denied", reason: "declined" }]);
    });
    expect(await store.getMemory(mem.id)).not.toBeNull();
  });

  it("the permissions editor stores a grant; always-ask tools cannot be set to Allow", async () => {
    const { store } = await mountApp({ hash: "#personality" });
    const panel = await screen.findByRole("region", { name: "Tools for The Fortress" });
    const time = within(panel).getByLabelText("Current time for The Fortress") as HTMLSelectElement;
    expect(time.value).toBe("allow");
    fireEvent.change(time, { target: { value: "deny" } });
    await waitFor(async () => expect(await store.listToolGrants(DEFAULT_PERSONALITY_ID)).toMatchObject([{ tool_id: "fortress.current_time", mode: "deny" }]));
    const forget = within(panel).getByLabelText("Delete a memory for The Fortress") as HTMLSelectElement;
    expect([...forget.options].map((o) => o.value)).toEqual(["ask", "deny"]);
  });
});

describe("Tool calling switch for a model server", () => {
  it("is off for a new server and saves the option when switched on", async () => {
    const { runtime, store } = await mountApp({ hash: "#settings" });
    await runtime.saveProvider({ kind: "openai-compatible", display_name: "LM Studio", endpoint: "http://localhost:1234/v1", enabled: true, options: { context_window: 4096 } });
    fireEvent.click(await screen.findByRole("button", { name: "Check again" }));
    const card = await screen.findByRole("article", { name: "LM Studio" });
    const box = within(card).getByRole("checkbox", { name: /Tool calling/ }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    await waitFor(async () => expect((await store.listProviderConfigs())[0]!.options).toEqual({ context_window: 4096, tool_calling: true }));
  });
});
