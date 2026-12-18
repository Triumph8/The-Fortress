import { describe, expect, it } from "@jest/globals";
import { DEFAULT_PERSONALITY_ID } from "@fortress/core";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { CommandScreen } from "../src/views/Command.tsx";
import { json, mount } from "./harness.tsx";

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

  it("Search the web reads Wikipedia for that message only, through the gateway, and the reply lists its sources", async () => {
    const wiki = async (url: string) => url.includes("list=search")
      ? json(200, { query: { search: [{ title: "Psalm 23" }] } })
      : json(200, { query: { pages: [{ title: "Psalm 23", extract: "Psalm 23 begins: The Lord is my shepherd.", fullurl: "https://en.wikipedia.org/wiki/Psalm_23" }] } });
    const { runtime, transport } = await mount(<CommandScreen />, { transport: wiki as never, settings: { "network.internet.enabled": true } });
    const p = await runtime.saveProvider({ kind: "mock", display_name: "Test", endpoint: "", enabled: true, options: {} });
    await runtime.store.setSetting("default_provider_id", p.id);
    await fireEvent.press(await screen.findByRole("radio", { name: "Search the web" }));
    expect(screen.getByText(/over this iPhone's internet connection/)).toBeTruthy();
    await type("What is Psalm 23?");
    await press("Send");
    expect(await screen.findByText(/Sources \(web\)/, {}, { timeout: 5000 })).toBeTruthy();
    expect(transport.mock.calls.map(([url]) => url.slice(0, 41))).toEqual(["https://en.wikipedia.org/w/api.php?action", "https://en.wikipedia.org/w/api.php?action"]);
    const [thread] = await runtime.store.listConversations();
    const reply = (await runtime.store.listMessages(thread!.id))[1]!;
    expect(reply.content).toMatch(/\n\n---\nSources \(web\):\n- \[1\] Psalm 23 \(Wikipedia\): https:\/\/en\.wikipedia\.org\/wiki\/Psalm_23$/);
    expect((await runtime.store.listAudit(50)).filter((a) => a.kind === "egress").map((a) => (a.detail as { purpose: string }).purpose).reverse()).toEqual(["web:search", "web:read"]);
    // Back to off for the next message.
    expect(screen.getByRole("radio", { name: "No web" }).props.accessibilityState).toMatchObject({ selected: true });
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

  it("a conversation set to the library shows the passages a reply drew on, apart from the reply", async () => {
    const { runtime, transport } = await mount(<CommandScreen />, {
      seed: async (r) => {
        const p = await r.saveProvider({ kind: "mock", display_name: "Test", endpoint: "", enabled: true, options: {} });
        await r.store.setSetting("default_provider_id", p.id);
        const [col] = await r.store.listCollections();
        await r.knowledge.importFile(col!.id, { name: "caves.md", bytes: new TextEncoder().encode("# Ice caves\n\nIce caves keep a steady temperature all winter."), mediaType: "text/markdown" });
        await r.personalities.create("agent", { ...(await r.personalities.load(DEFAULT_PERSONALITY_ID)).document, name: "Archivist" }, DEFAULT_PERSONALITY_ID);
      },
    });
    await press("Conversation options");
    expect(screen.getByRole("radio", { name: "Off" }).props.accessibilityState).toMatchObject({ selected: true }); // the library is off until chosen
    await fireEvent.press(screen.getByRole("radio", { name: "All collections" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Archivist" }));
    await press("Conversation options"); // fold them away
    expect(screen.getByText("Options · Archivist · all collections")).toBeTruthy();

    await type("How warm are the ice caves?");
    await press("Send");
    const sources = await screen.findByRole("button", { name: "Sources from your library · 1 passage" });
    await fireEvent.press(sources);
    expect(await screen.findByText(/^\[1\] Ice caves/)).toBeTruthy();
    expect(screen.getByText(/Ice caves keep a steady temperature all winter\./)).toBeTruthy();
    expect(screen.getByText(/The reply above is the AI's own words/)).toBeTruthy();

    const [thread] = await runtime.store.listConversations();
    const settings = await runtime.store.getConversationSettings(thread!.id);
    expect(settings).toMatchObject({ knowledge_mode: "all" });
    expect(settings.agent_id).not.toBeNull();
    expect(transport).not.toHaveBeenCalled();
  });
});
