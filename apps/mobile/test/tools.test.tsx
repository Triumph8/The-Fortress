/* Tools on the iPhone (contracts/tools-spec.md), driven by the test provider's "/tool": a call that
   is allowed runs and shows in the thread; one that must ask waits on a card for the person;
   the permissions editor changes what an agent may do. */
import { describe, expect, it } from "@jest/globals";
import { DEFAULT_PERSONALITY_ID, parseToolRecord } from "@fortress/core";
import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { CommandScreen } from "../src/views/Command.tsx";
import { PersonalityScreen } from "../src/views/Personality.tsx";
import { mount } from "./harness.tsx";

const type = (text: string) => fireEvent.changeText(screen.getByLabelText("Message"), text);
const press = (name: string | RegExp) => fireEvent.press(screen.getByRole("button", { name }));

async function withTestProvider() {
  const m = await mount(<CommandScreen />);
  const p = await m.runtime.saveProvider({ kind: "mock", display_name: "Test", endpoint: "", enabled: true, options: {} });
  await m.runtime.store.setSetting("default_provider_id", p.id);
  return m;
}

const records = async (runtime: Awaited<ReturnType<typeof mount>>["runtime"]) => {
  const [thread] = await runtime.store.listConversations();
  return (await runtime.store.listMessages(thread!.id)).filter((m) => m.role === "tool").map((m) => parseToolRecord(m.content)!);
};

describe("Tools on the iPhone", () => {
  it("an allowed call runs, is shown in the thread, and its result can be opened", async () => {
    const { runtime } = await withTestProvider();
    await type("/tool current_time");
    await press("Send");
    expect(await screen.findByText(/^Test provider \(not AI\)\. current_time returned: "\d{4}-/)).toBeTruthy();
    expect(screen.getByLabelText("Tool Current time: ran")).toBeTruthy();
    await press("Show result of Current time");
    expect(screen.getAllByText(/^\d{4}-\d{2}-\d{2}T/).length).toBeGreaterThan(0);
    expect((await records(runtime))[0]).toMatchObject({ tool: "fortress.current_time", status: "ok" });
  });

  it("a call that must ask waits for the person; allowing it runs it", async () => {
    const { runtime } = await withTestProvider();
    await type('/tool remember {"content": "Keeps bees."}');
    await press("Send");
    const card = await screen.findByLabelText("Approve Propose a memory?");
    expect(within(card).getByText(/Changes data on this device\. Asking because this agent asks before using it\./)).toBeTruthy();
    expect(within(card).getByLabelText("Arguments").props.children).toContain('"content": "Keeps bees."');
    fireEvent.press(within(card).getByRole("button", { name: "Allow once" }));
    expect(await screen.findByText(/remember returned: "Proposed\./)).toBeTruthy();
    expect(screen.queryByLabelText("Approve Propose a memory?")).toBeNull();
    const [m] = await runtime.store.listMemories();
    expect(m).toMatchObject({ content: "Keeps bees.", origin: "inferred", review_status: "pending" });
    expect((await runtime.store.listAudit(20)).some((a) => a.kind === "approval" && a.detail.allowed === true)).toBe(true);
  });

  it("declining keeps the data and says so; Stop while asking declines", async () => {
    const { runtime } = await withTestProvider();
    const mem = await runtime.memories.addStated("Lives by the lake.");
    await type(`/tool forget_memory {"memory_id": "${mem.id}"}`);
    await press("Send");
    const card = await screen.findByLabelText("Approve Delete a memory?");
    expect(within(card).getByText(/always needs your approval/)).toBeTruthy();
    fireEvent.press(within(card).getByRole("button", { name: "Don't allow" }));
    expect(await screen.findByText(/forget_memory failed: "The user did not allow this call \(you declined it\)\."/)).toBeTruthy();
    expect(await runtime.store.getMemory(mem.id)).not.toBeNull();
    expect(screen.getByLabelText("Tool Delete a memory: not allowed")).toBeTruthy();

    await type(`/tool forget_memory {"memory_id": "${mem.id}"}`);
    await press("Send");
    await screen.findByLabelText("Approve Delete a memory?");
    await press("Stop");
    await waitFor(() => expect(screen.queryByLabelText("Approve Delete a memory?")).toBeNull());
    expect(await runtime.store.getMemory(mem.id)).not.toBeNull();
    expect((await records(runtime)).map((r) => r.reason)).toEqual(["declined", "declined"]);
  });

  it("the permissions editor changes what the core personality may do", async () => {
    const { runtime } = await mount(<PersonalityScreen />);
    const panel = await screen.findByLabelText("Tools for The Fortress");
    const timeChoice = within(panel).getByLabelText("Current time for The Fortress");
    fireEvent.press(within(timeChoice).getByRole("radio", { name: "Don't allow" }));
    await waitFor(async () => expect(await runtime.store.listToolGrants(DEFAULT_PERSONALITY_ID)).toMatchObject([{ tool_id: "fortress.current_time", mode: "deny" }]));
    const forget = within(panel).getByLabelText("Delete a memory for The Fortress");
    expect(within(forget).queryByRole("radio", { name: "Allow" })).toBeNull(); // always asks: only ask or don't allow
  });
});
