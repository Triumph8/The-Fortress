/* The conversation turn end to end (core service + real SQLite): acceptance 10, 11, 14, 15. */
import { MemoryService } from "@fortress/core";
import { describe, expect, it } from "vitest";
import { collect, handle, ids, scripted, service } from "./helpers.ts";

const never = { aborted: false, addEventListener() {}, removeEventListener() {} };
const kinds = (events: { type: string }[]) => events.map((e) => e.type);

describe("conversation turn", () => {
  it("with no provider: the message is saved and a reason is given (acceptance 10)", async () => {
    const { svc, store } = await service();
    const c = await svc.create();
    const events = await collect(svc.send(c.id, "Hello Fortress", never));
    expect(kinds(events)).toEqual(["user", "notice", "done"]);
    expect(events[1]).toMatchObject({ type: "notice", code: "not-configured" });
    expect((await store.listMessages(c.id)).map((m) => m.content)).toEqual(["Hello Fortress"]);
    expect((await store.getConversation(c.id))!.title).toBe("Hello Fortress");
  });

  it("streams a reply and saves it as complete (acceptance 11)", async () => {
    const { svc, store } = await service([handle(scripted("mock"))]);
    const c = await svc.create();
    const events = await collect(svc.send(c.id, "Describe it", never));
    expect(kinds(events)).toEqual(["user", "meta", "delta", "delta", "delta", "done"]);
    const done = events.at(-1) as { message: { content: string; status: string; model_id: string } };
    expect(done.message).toMatchObject({ content: "Crystal clear.", status: "complete", model_id: "mock-model" });
    expect((await store.listMessages(c.id)).map((m) => m.role)).toEqual(["user", "assistant"]);
  });

  it("Stop keeps the partial reply, marked partial (acceptance 11)", async () => {
    const { svc, store } = await service([handle(scripted("mock", { pieces: ["one ", "two ", "three ", "four"] }))]);
    const c = await svc.create();
    const controller = new AbortController();
    const seen: string[] = [];
    for await (const ev of svc.send(c.id, "Count", controller.signal)) {
      seen.push(ev.type);
      if (ev.type === "delta" && seen.filter((t) => t === "delta").length === 2) controller.abort();
    }
    expect(seen.at(-1)).toBe("done");
    expect(seen).toContain("notice");
    const reply = (await store.listMessages(c.id))[1]!;
    expect(reply).toMatchObject({ content: "one two ", status: "partial" });
  });

  it("a listener that walks away mid-reply still leaves the partial reply saved", async () => {
    const { svc, store } = await service([handle(scripted("mock", { pieces: ["a", "b", "c"] }))]);
    const c = await svc.create();
    for await (const ev of svc.send(c.id, "Go", never)) {
      if (ev.type === "delta") break; // e.g. the view was closed
    }
    expect((await store.listMessages(c.id))[1]).toMatchObject({ content: "a", status: "partial" });
  });

  it("a provider failure part-way keeps the text and says so", async () => {
    const { svc, store } = await service([handle(scripted("mock", { pieces: ["Half an ans"], fail: true }))]);
    const c = await svc.create();
    const events = await collect(svc.send(c.id, "Tell me", never));
    const notice = events.find((e) => e.type === "notice") as { code: string; message: string };
    expect(notice.code).toBe("provider-error");
    expect(notice.message).toMatch(/partial reply was kept/);
    expect((await store.listMessages(c.id))[1]).toMatchObject({ content: "Half an ans", status: "partial" });
  });

  it("never falls back from an on-device provider to a local-network one (acceptance 14)", async () => {
    const phone = scripted("phone", { available: false });
    const lm = scripted("lm", { locality: "local-network" });
    const { svc, store } = await service([handle(phone), handle(lm)]);
    await store.setSetting("network.local_network.enabled", true);
    await store.setSetting("default_provider_id", "phone");
    const c = await svc.create();
    const events = await collect(svc.send(c.id, "Hi", never));
    expect(events[1]).toMatchObject({ type: "notice", code: "unavailable" });
    expect(lm.lastMessages).toEqual([]); // never contacted for generation
  });

  it("a blocked local-network provider is reported as blocked, not unavailable", async () => {
    const { svc, store } = await service([handle(scripted("lm", { locality: "local-network" }))]);
    await store.setSetting("default_provider_id", "lm");
    const c = await svc.create();
    const events = await collect(svc.send(c.id, "Hi", never));
    expect(events[1]).toMatchObject({ type: "notice", code: "policy-blocked" });
  });

  it("disabled providers are not even asked whether they are available", async () => {
    let asked = false;
    const p = scripted("off");
    const discover = p.discover;
    p.discover = async () => { asked = true; return discover(); };
    const { svc } = await service([handle(p, false)]);
    const c = await svc.create();
    await collect(svc.send(c.id, "Hi", never));
    expect(asked).toBe(false);
  });

  it("builds the prompt from persona, confirmed memories and history (acceptance 15, in context)", async () => {
    const mock = scripted("mock", { contextWindow: 4096 });
    const { svc, store, clock } = await service([handle(mock)]);
    const mem = new MemoryService(store, clock, ids(clock));
    await mem.addStated("I prefer metric units");
    const c = await svc.create();
    await collect(svc.send(c.id, "First", never));
    const [firstUser] = await store.listMessages(c.id);
    await mem.proposeInferred("Pending guess", { messageId: firstUser!.id }); // not confirmed: must not appear
    await store.setSetting("user_display_name", "Kal");
    const events = await collect(svc.send(c.id, "Second", never));

    const system = mock.lastMessages[0]!.content;
    expect(system).toMatch(/do not claim to be conscious/);
    expect(system).toContain("The user's name is Kal.");
    expect(system).toContain("- I prefer metric units (stated by user)");
    expect(system).not.toContain("Pending guess");
    expect(mock.lastMessages.slice(1).map((m) => m.content)).toEqual(["First", "Crystal clear.", "Second"]);
    expect(events[1]).toMatchObject({ type: "meta", prompt: { budget: 4096, dropped: { history: 0 } } });
  });

  it("a message too long for the model's context is saved but not sent", async () => {
    const mock = scripted("mock", { contextWindow: 512 });
    const { svc, store } = await service([handle(mock)]);
    const c = await svc.create();
    const events = await collect(svc.send(c.id, "x".repeat(4000), never));
    expect(events[1]).toMatchObject({ type: "notice", code: "context-overflow" });
    expect(mock.lastMessages).toEqual([]);
    expect(await store.listMessages(c.id)).toHaveLength(1);
  });

  it("uses the provider's configured default model when set", async () => {
    const mock = scripted("mock");
    const { svc } = await service([handle(mock, true, { default_model: "custom-7b" })]);
    const c = await svc.create();
    const events = await collect(svc.send(c.id, "Hi", never));
    expect(events[1]).toMatchObject({ type: "meta", model: "custom-7b" });
  });
});
