import { describe, expect, it } from "@jest/globals";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { CommandScreen } from "../src/views/Command.tsx";
import { mount } from "./harness.tsx";

const type = (text: string) => fireEvent.changeText(screen.getByLabelText("Message"), text);
const press = (name: string | RegExp) => fireEvent.press(screen.getByRole("button", { name }));

describe("Command (iPhone)", () => {
  it("saves the message and says why there is no reply when no provider is enabled; nothing leaves the phone", async () => {
    const { runtime, transport } = await mount(<CommandScreen />);
    await type("Is the water stored?");
    await press("Send");
    expect(await screen.findByText(/No AI provider is enabled\. Your message was saved\./)).toBeTruthy();
    expect(screen.getAllByText("Is the water stored?")).toHaveLength(2); // the message, and the thread named after it
    const [thread] = await runtime.store.listConversations();
    expect((await runtime.store.listMessages(thread!.id)).map((m) => m.content)).toEqual(["Is the water stored?"]);
    expect(transport).not.toHaveBeenCalled();
  });

  it("streams a reply from the test provider and keeps it", async () => {
    const { runtime } = await mount(<CommandScreen />);
    const p = await runtime.saveProvider({ kind: "mock", display_name: "Test", endpoint: "", enabled: true, options: {} });
    await runtime.store.setSetting("default_provider_id", p.id);
    await type("Hello ice");
    await press("Send");
    expect(await screen.findByText('Test provider (not AI). You said: "Hello ice"')).toBeTruthy();
    expect(screen.getByText("fortress-mock")).toBeTruthy();
    const [thread] = await runtime.store.listConversations();
    expect((await runtime.store.listMessages(thread!.id)).map((m) => [m.role, m.status])).toEqual([["user", "complete"], ["assistant", "complete"]]);
  });

  it("Stop keeps the reply so far and marks it", async () => {
    const { runtime, gate } = await mount(<CommandScreen />);
    const p = await runtime.saveProvider({ kind: "mock", display_name: "Test", endpoint: "", enabled: true, options: {} });
    await runtime.store.setSetting("default_provider_id", p.id);
    gate.hold();
    await type("Long answer please");
    await press("Send");
    await screen.findByText(/replying/);
    await press("Stop");
    await act(async () => gate.release());
    expect(await screen.findByText(/Stopped early/)).toBeTruthy();
    const [thread] = await runtime.store.listConversations();
    const reply = (await runtime.store.listMessages(thread!.id))[1]!;
    expect(reply.status).toBe("partial");
    expect(reply.content.startsWith("Test ")).toBe(true);
  });

  it("starts, switches and deletes threads, asking before deleting", async () => {
    const { runtime } = await mount(<CommandScreen />);
    const first = await runtime.conversations.create();
    await runtime.conversations.rename(first.id, "Cabin supplies");
    await press("New conversation");
    await act(async () => press(/Threads \(2\)/));
    expect(screen.getByRole("button", { name: "Open Cabin supplies" })).toBeTruthy();
    await press("Open Cabin supplies");
    expect(screen.getByRole("header", { name: "Cabin supplies" })).toBeTruthy();
    await press(/Threads/);
    await press("Delete this thread…");
    expect((await runtime.store.listConversations()).length).toBe(2); // not yet
    await press("Delete for good");
    await waitFor(async () => expect((await runtime.store.listConversations()).map((c) => c.title)).not.toContain("Cabin supplies"));
  });
});
