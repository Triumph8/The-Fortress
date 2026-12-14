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

describe("Tool servers (MCP) in the browser app", () => {
  it("add a server, fetch its tools, see them under Personality, and call one with approval", async () => {
    const { startMcpStub } = await import("../../../packages/mcp/test/stub-mcp.ts");
    const mcp = await startMcpStub({
      tools: [{ name: "list_files", title: "List files", annotations: { readOnlyHint: true }, answer: () => ({ content: [{ type: "text", text: "notes.txt" }] }) }],
    });
    try {
      const { runtime, store } = await mountApp({
        hash: "#settings",
        fetch: ((u: string, i: RequestInit) => globalThis.fetch(u, i)) as typeof fetch,
        seed: async (rt) => {
          await rt.store.setSetting("network.local_network.enabled", true);
          const c = await rt.saveProvider({ kind: "mock", display_name: "Test provider (not AI)", endpoint: "", enabled: true, options: {} });
          await rt.store.setSetting("default_provider_id", c.id);
        },
      });
      fireEvent.click(await screen.findByRole("button", { name: "Add a tool server…" }));
      const form = screen.getByRole("form", { name: "Add a tool server" });
      fireEvent.change(within(form).getByLabelText(/Address/), { target: { value: mcp.endpoint } });
      expect(within(form).getByText(/Counts as: Local network/)).toBeTruthy();
      fireEvent.click(within(form).getByRole("button", { name: "Add server" }));
      const card = await screen.findByRole("article", { name: "Tool server REA" });
      expect(within(card).getByText(/No tools fetched yet/)).toBeTruthy();
      fireEvent.click(within(card).getByRole("button", { name: "Check tools" }));
      expect(await within(card).findByText("1 tool from stub-mcp 1.0.0")).toBeTruthy();
      expect((await within(card).findByLabelText("Risk of list_files") as HTMLSelectElement).value).toBe("read");

      location.hash = "#personality";
      const panel = await screen.findByRole("region", { name: "Tools for The Fortress" });
      const group = await within(panel).findByRole("group", { name: "Tools from REA" });
      expect(within(group).getByText(/1 tools, 0 on/)).toBeTruthy();
      const grant = within(group).getByLabelText("List files for The Fortress") as HTMLSelectElement;
      expect(grant.value).toBe("deny"); // MCP tools are off until turned on
      fireEvent.change(grant, { target: { value: "ask" } });
      expect(await within(group).findByText(/1 tools, 1 on/)).toBeTruthy();

      location.hash = "#command";
      await screen.findByLabelText("Message");
      fireEvent.change(screen.getByLabelText("Message"), { target: { value: "/tool REA_list_files {}" } });
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      const ask = await screen.findByRole("alertdialog", { name: "Approve List files?" });
      expect(within(ask).getByText(/from REA/)).toBeTruthy();
      fireEvent.click(within(ask).getByRole("button", { name: "Allow once" }));
      await waitFor(async () => {
        const [c] = await store.listConversations();
        expect((await store.listMessages(c!.id)).at(-1)!.content).toMatch(/REA_list_files returned: "Result of REA_list_files \(quoted data/);
      });
      const audit = (await store.listAudit(50)).filter((a) => a.kind === "egress").map((a) => a.detail.purpose);
      expect(audit).toContain("mcp:tools/call");
      expect(runtime.mcp).toBeTruthy();
    } finally {
      await mcp.close();
    }
  });
});
