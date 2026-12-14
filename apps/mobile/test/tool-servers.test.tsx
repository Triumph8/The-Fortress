/* Tool servers (MCP) on the iPhone: add one, fetch its tools through the network gateway, set a
   tool's risk, and see it under Personality → Tools. The server is answered in-process through
   the test transport (the MCP client itself is tested against a real server in packages/mcp). */
import { describe, expect, it } from "@jest/globals";
import type { Transport } from "@fortress/egress";
import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { PersonalityScreen } from "../src/views/Personality.tsx";
import { SettingsScreen } from "../src/views/Settings.tsx";
import { mount } from "./harness.tsx";

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole("button", { name }));

/* A minimal MCP server: JSON answers, a session id, one read-only tool. */
const mcpTransport = (seen: string[]): Transport => async (_url, init) => {
  const body = JSON.parse(init.body ?? "{}") as { id?: number; method: string };
  seen.push(`${body.method} ${init.headers["mcp-session-id"] ?? "-"}`);
  const result = body.method === "initialize"
    ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "rea", version: "0.9" } }
    : body.method === "tools/list"
      ? { tools: [{ name: "decompile", title: "Decompile a binary", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: { path: { type: "string" } } } }] }
      : {};
  const text = body.id === undefined ? "" : JSON.stringify({ jsonrpc: "2.0", id: body.id, result });
  const headers: Record<string, string> = { "content-type": "application/json", ...(body.method === "initialize" ? { "mcp-session-id": "sess-9" } : {}) };
  return {
    ok: true, status: body.id === undefined ? 202 : 200, body: null,
    headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
    text: async () => text, json: async () => JSON.parse(text),
  };
};

describe("Tool servers on the iPhone", () => {
  it("adds a server, fetches its tools, lets the risk be changed, and its tools ask first under Personality", async () => {
    const seen: string[] = [];
    const { runtime } = await mount(<SettingsScreen />, { transport: mcpTransport(seen), settings: { "network.local_network.enabled": true } });
    await screen.findByText("No tool server yet.");
    press("Add a tool server…");
    const form = await screen.findByLabelText("Add a tool server");
    fireEvent.changeText(within(form).getByLabelText("Address"), "http://192.168.1.20:3000/mcp");
    expect(await within(form).findByText(/Counts as: Local network/)).toBeTruthy();
    fireEvent.press(within(form).getByRole("button", { name: "Add server" }));
    const card = await screen.findByLabelText("Tool server REA");
    fireEvent.press(within(card).getByRole("button", { name: "Check tools of REA" }));
    expect(await within(card).findByText("1 tool from rea 0.9")).toBeTruthy();
    expect(seen).toEqual(["initialize -", "notifications/initialized sess-9", "tools/list sess-9"]);

    fireEvent.press(await within(card).findByRole("button", { name: "Show tools" }));
    const risk = await within(card).findByLabelText("Risk of decompile");
    fireEvent.press(within(risk).getByRole("radio", { name: "Changes data on this device" }));
    await waitFor(async () => expect((await runtime.store.listMcpServers())[0]!.tool_risks).toEqual({ decompile: "write-local" }));

    fireEvent(within(card).getByLabelText("Enable REA"), "valueChange", false);
    await waitFor(async () => expect((await runtime.store.listMcpServers())[0]!.enabled).toBe(false));
  });

  it("the server's tools appear in the permissions editor, folded and off until turned on", async () => {
    await mount(<PersonalityScreen />, {
      seed: async (rt) => {
        const s = await rt.addMcpServer("REA", "http://192.168.1.20:3000/mcp");
        await rt.store.upsertMcpServer({ ...s, tools: [{ name: "decompile", title: "Decompile a binary", annotations: { readOnlyHint: true } }] });
      },
    });
    const panel = await screen.findByLabelText("Tools for The Fortress");
    const group = await within(panel).findByLabelText("Tools from REA");
    expect(within(group).getByText("1 tools, 0 on")).toBeTruthy();
    expect(within(group).queryByLabelText("Decompile a binary for The Fortress")).toBeNull();
    fireEvent.press(within(group).getByRole("button", { name: "Show tools from REA" }));
    const choice = await within(group).findByLabelText("Decompile a binary for The Fortress");
    expect(within(choice).getByRole("radio", { name: "Don't allow" }).props.accessibilityState).toMatchObject({ selected: true });
    fireEvent.press(within(choice).getByRole("radio", { name: "Ask first" }));
    expect(await within(group).findByText("1 tools, 1 on")).toBeTruthy();
  });
});
