/* The conversation turn end to end (core service + real SQLite): acceptance 10, 11, 14, 15. */
import { ConversationService, DEFAULT_PERSONA, MemoryService, NETWORK_SETTINGS, WEB_HEADER, WEB_REPORT_HEADER } from "@fortress/core";
import { describe, expect, it } from "vitest";
import { collect, freshStore, handle, ids, scripted, service, testClock } from "./helpers.ts";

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

describe("web research for one message (web-spec)", () => {
  const PSALM = { title: "Psalm 23", url: "https://en.wikipedia.org/wiki/Psalm_23", site: "Wikipedia" };
  const researcher = (passages = [{ source: PSALM, heading: "", text: "The Lord is my shepherd." }], problems: string[] = []) => {
    const asked: string[] = [];
    return {
      asked,
      web: { async research(q: string) {
        asked.push(q);
        return { mode: "wikipedia" as const, query: "psalm 23", sources: [PSALM], passages, problems, blocked: false };
      } },
    };
  };
  async function setup(r: ReturnType<typeof researcher>, internet = true) {
    const { store, driver } = await freshStore();
    const clock = testClock();
    const provider = scripted("mock", { pieces: ["It says [1]."] });
    const svc = new ConversationService({ store, clock, ids: ids(clock), persona: DEFAULT_PERSONA, providers: async () => [handle(provider)], web: r.web });
    if (internet) await store.setSetting(NETWORK_SETTINGS.internet, true);
    return { store, driver, svc, provider };
  }

  it("with Internet off nothing is fetched or asked, and the message is kept", async () => {
    const r = researcher();
    const { svc, store, provider } = await setup(r, false);
    const c = await svc.create();
    const events = await collect(svc.send(c.id, "What is Psalm 23?", never, { web: "answer" }));
    expect(kinds(events)).toEqual(["user", "notice", "done"]);
    expect(events[1]).toMatchObject({ code: "policy-blocked", message: "Web search needs Internet switched on in Settings → Network. Your message was saved; nothing was sent." });
    expect(r.asked).toEqual([]);
    expect(provider.lastMessages).toEqual([]);
    expect((await store.listMessages(c.id)).map((m) => m.role)).toEqual(["user"]);
  });

  it("passages go into the prompt as web material, and the reply keeps its sources", async () => {
    const r = researcher();
    const { svc, store, provider } = await setup(r);
    const c = await svc.create();
    const events = await collect(svc.send(c.id, "What is Psalm 23?", never, { web: "answer" }));
    expect(kinds(events)).toEqual(["user", "web", "meta", "delta", "delta", "done"]);
    expect(events[1]).toMatchObject({ type: "web", included: 1 });
    expect(r.asked).toEqual(["What is Psalm 23?"]);
    const system = provider.lastMessages[0]!.content;
    expect(system).toContain(WEB_HEADER + "\n\n[1] Psalm 23 (Wikipedia, https://en.wikipedia.org/wiki/Psalm_23)\n\"\"\"\nThe Lord is my shepherd.\n\"\"\"");
    expect(system).not.toContain("Write the answer as a report");
    const reply = (await store.listMessages(c.id))[1]!;
    expect(reply.content).toBe("It says [1].\n\n---\nSources (web):\n- [1] Psalm 23 (Wikipedia): https://en.wikipedia.org/wiki/Psalm_23");
  });

  it("a web report asks for a report, with more room for it", async () => {
    const { svc, provider } = await setup(researcher());
    const c = await svc.create();
    const events = await collect(svc.send(c.id, "Psalm 23", never, { web: "report" }));
    expect(provider.lastMessages[0]!.content).toContain(WEB_REPORT_HEADER);
    expect((events.find((e) => e.type === "meta") as { prompt: { replyReserve: number } }).prompt.replyReserve).toBe(1365); // 4096 / 3
  });

  it("when nothing usable is found, the person is told, and the model answers without sources", async () => {
    const { svc, store, provider } = await setup(researcher([], ["Wikipedia has no article matching “zz”."]));
    const c = await svc.create();
    const events = await collect(svc.send(c.id, "zz", never, { web: "answer" }));
    const notice = events.find((e) => e.type === "notice") as { code: string; message: string };
    expect(notice).toMatchObject({ code: "web", message: "Nothing usable was found on the web for this message (Wikipedia has no article matching “zz”.). The reply below is the model's own, without web sources." });
    expect(provider.lastMessages[0]!.content).not.toContain(WEB_HEADER);
    expect((await store.listMessages(c.id))[1]!.content).toBe("It says [1].");
  });
});
