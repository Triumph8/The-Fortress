import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mountApp } from "./harness.tsx";

const type = (text: string) => fireEvent.change(screen.getByLabelText("Message"), { target: { value: text } });
const send = (text: string) => {
  type(text);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
};

async function addMockProvider(runtime: Awaited<ReturnType<typeof mountApp>>["runtime"]) {
  const c = await runtime.saveProvider({ kind: "mock", display_name: "Test provider (not AI)", endpoint: "", enabled: true, options: {} });
  await runtime.store.setSetting("default_provider_id", c.id);
}

describe("Command (acceptance 10, 11, 16)", () => {
  it("with no provider, the message is saved and the reason is shown", async () => {
    const { store } = await mountApp();
    await screen.findByText(/Everything stays on this device/);
    send("Hello Fortress");
    expect(await screen.findByText(/No AI provider is enabled/)).toBeTruthy();
    expect(screen.getByText("Hello Fortress", { selector: ".msg.user .body" })).toBeTruthy();
    const [c] = await store.listConversations();
    expect(c!.title).toBe("Hello Fortress");
    expect((await store.listMessages(c!.id)).map((m) => m.content)).toEqual(["Hello Fortress"]);
  });

  it("the test provider streams a reply that is saved", async () => {
    const { runtime, store } = await mountApp();
    await addMockProvider(runtime);
    send("Hi there");
    await waitFor(() => expect(document.querySelector(".msg.assistant:not(.streaming) .body")?.textContent).toBe('Test provider (not AI). You said: "Hi there"'));
    const [c] = await store.listConversations();
    expect((await store.listMessages(c!.id))[1]).toMatchObject({ status: "complete", model_id: "fortress-mock" });
  });

  it("Search the web is for one message, and with Internet off nothing is sent", async () => {
    const { runtime, store } = await mountApp();
    await addMockProvider(runtime);
    const web = await screen.findByLabelText("Web for this message");
    fireEvent.change(web, { target: { value: "answer" } });
    send("What is Psalm 23?");
    expect(await screen.findByText(/Web search needs Internet switched on in Settings → Network/)).toBeTruthy();
    const [c] = await store.listConversations();
    expect((await store.listMessages(c!.id)).map((m) => m.role)).toEqual(["user"]);
    expect((await store.listAudit(50)).filter((a) => a.kind === "egress")).toEqual([]);
    await waitFor(() => expect((web as HTMLSelectElement).value).toBe("off"));
  });

  it("Stop keeps the partial reply and marks it", async () => {
    const { runtime, store, gate } = await mountApp();
    await addMockProvider(runtime);
    gate.hold();
    send("one two three four five");
    await waitFor(() => expect(document.querySelector(".msg.streaming .body")?.textContent).toBe("Test "));
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    gate.release();
    expect(await screen.findByText("Stopped early")).toBeTruthy();
    expect(await screen.findByText(/Stopped. The reply so far was kept./)).toBeTruthy(); // may land in a later render than the status tag
    const [c] = await store.listConversations();
    expect((await store.listMessages(c!.id))[1]).toMatchObject({ content: "Test ", status: "partial" });
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
  });

  it("creates, renames and deletes conversations", async () => {
    const { store } = await mountApp();
    fireEvent.click(await screen.findByRole("button", { name: "New conversation" }));
    await waitFor(async () => expect(await store.listConversations()).toHaveLength(1));
    fireEvent.click(await screen.findByRole("button", { name: "Rename" }));
    fireEvent.change(screen.getByLabelText("Conversation title"), { target: { value: "Ice plans" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Ice plans", { selector: ".chat-head .title" })).toBeTruthy();
    expect(within(screen.getByLabelText("Conversations")).getByText("Ice plans")).toBeTruthy();

    send("note");
    await screen.findByText(/No AI provider is enabled/);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("alertdialog").textContent).toContain("its 1 message");
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    await waitFor(async () => expect(await store.listConversations()).toEqual([]));
    expect((await store.exportData()).messages).toEqual([]);
  });

  it("renders model Markdown safely: no scripts, no images, no javascript: links", async () => {
    const evil = [
      "# Title", "<script>alert(1)</script>", "<img src=x onerror=alert(1)>", "![pic](https://example.com/x.png)",
      "[click](javascript:alert(1))", "**bold** and `code`", "```js", "console.log('<b>hi</b>')", "```", "| a | b |", "|---|---|", "| 1 | 2 |",
    ].join("\n");
    await mountApp({
      seed: async (rt) => {
        const c = await rt.conversations.create("Safety");
        await rt.store.insertMessage({ id: "0193c0de-9999-7000-8000-000000000001", conversation_id: c.id, role: "assistant", content: evil, provider_id: null, model_id: "x", status: "complete", created_at: "2026-12-13T10:00:01.000Z" });
      },
    });
    const body = await waitFor(() => {
      const el = document.querySelector(".msg.assistant .body");
      if (!el?.querySelector("h2")) throw new Error("not rendered yet");
      return el;
    });
    expect(body.querySelectorAll("script, img, iframe, object").length).toBe(0);
    expect([...body.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["https://example.com/x.png"]);
    expect(body.textContent).toContain("<script>alert(1)</script>");
    expect(body.querySelector("strong")?.textContent).toBe("bold");
    expect(body.querySelector("pre code")?.textContent).toBe("console.log('<b>hi</b>')");
    expect(body.querySelectorAll("table td").length).toBe(2);
  });

  it("never touches the network when no network provider is used", async () => {
    const { runtime, fetchSpy } = await mountApp();
    await addMockProvider(runtime);
    send("offline please");
    await waitFor(() => expect(document.querySelector(".msg.assistant:not(.streaming)")).toBeTruthy());
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
