/* Apple's on-device model in the iPhone app: the adapter over the native module (scripted here; the
   Swift side is tested on GitHub's Macs and, for real replies, on the iPhone), Settings, and a
   conversation turn on the Command screen. */
import { describe, expect, it, jest } from "@jest/globals";
import type { FoundationModelsBridge, FoundationModelsEvent, FoundationModelsStatus } from "@fortress/providers";
import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { bridgeOver, nativeFoundationModels } from "../src/foundation-models.ts";
import { CommandScreen } from "../src/views/Command.tsx";
import { SettingsScreen } from "../src/views/Settings.tsx";
import { mount } from "./harness.tsx";

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole("button", { name }));

/* A stand-in for the native module: records calls, and lets the test send events. */
function nativeModule(status: FoundationModelsStatus = { availability: "available", contextSize: 4096 }) {
  let listener: ((e: FoundationModelsEvent & { id: string }) => void) | null = null;
  const mod = {
    status: jest.fn(async () => status),
    start: jest.fn((_id: string, _request: string) => {}),
    cancel: jest.fn((_id: string) => {}),
    toolResult: jest.fn((_callId: string, _output: string) => {}),
    addListener: jest.fn((_name: "onEvent", fn: (e: FoundationModelsEvent & { id: string }) => void) => {
      listener = fn;
      return { remove() {} };
    }),
  };
  return { mod, send: (e: FoundationModelsEvent & { id: string }) => listener?.(e) };
}

/* A bridge that answers every request with a script, like the real one (events arrive later).
   After a "tool-call" it waits for the answer, which it keeps in `answers`. */
function scripted(status: FoundationModelsStatus, script: (request: unknown) => FoundationModelsEvent[], answers: string[] = []): FoundationModelsBridge {
  return {
    status: async () => status,
    run(request, onEvent) {
      let stopped = false;
      let answered: (() => void) | null = null;
      void (async () => {
        for (const e of script(request)) {
          await new Promise((r) => setTimeout(r, 0));
          if (stopped) return;
          onEvent(e);
          if (e.type === "tool-call") await new Promise<void>((r) => (answered = r));
        }
      })();
      return {
        cancel: () => { stopped = true; onEvent({ type: "done", finishReason: "cancelled" }); },
        toolResult: (_callId, output) => { answers.push(output); answered?.(); },
      };
    },
  };
}

describe("native module adapter", () => {
  it("is absent when the module is not in the build (tests, Expo Go)", () => {
    expect(nativeFoundationModels(() => null)).toBeNull();
  });

  it("sends the request as JSON with its own id, and routes events by id until done", async () => {
    const { mod, send } = nativeModule();
    const bridge = bridgeOver(mod);
    const a: FoundationModelsEvent[] = [];
    const b: FoundationModelsEvent[] = [];
    bridge.run({ messages: [{ role: "user", content: "A" }] }, (e) => a.push(e));
    bridge.run({ messages: [{ role: "user", content: "B" }] }, (e) => b.push(e));
    const [idA, jsonA] = mod.start.mock.calls[0]!;
    const [idB] = mod.start.mock.calls[1]!;
    expect(idA).not.toBe(idB);
    expect(JSON.parse(jsonA!)).toEqual({ messages: [{ role: "user", content: "A" }] });
    send({ id: idB!, type: "text", delta: "to B" });
    send({ id: idA!, type: "text", delta: "to A" });
    send({ id: idA!, type: "done", finishReason: "stop" });
    send({ id: idA!, type: "text", delta: "late" }); // after done: dropped
    expect(a).toEqual([{ type: "text", delta: "to A" }, { type: "done", finishReason: "stop" }]);
    expect(b).toEqual([{ type: "text", delta: "to B" }]);
  });

  it("cancels only a request that is still running", () => {
    const { mod, send } = nativeModule();
    const bridge = bridgeOver(mod);
    const h = bridge.run({ messages: [] }, () => {});
    const id = mod.start.mock.calls[0]![0];
    h.cancel();
    expect(mod.cancel).toHaveBeenCalledWith(id);
    send({ id, type: "done", finishReason: "cancelled" });
    h.cancel();
    expect(mod.cancel).toHaveBeenCalledTimes(1);
  });

  it("passes a tool's answer to the native side while the request runs", () => {
    const { mod, send } = nativeModule();
    const h = bridgeOver(mod).run({ messages: [] }, () => {});
    const id = mod.start.mock.calls[0]![0];
    h.toolResult("call-1", "12:00");
    expect(mod.toolResult).toHaveBeenCalledWith("call-1", "12:00");
    send({ id, type: "done", finishReason: "stop" });
    h.toolResult("call-2", "late");
    expect(mod.toolResult).toHaveBeenCalledTimes(1);
  });

  it("turns a failure to start into an error event", () => {
    const { mod } = nativeModule();
    mod.start.mockImplementation(() => { throw new Error("not linked"); });
    const events: FoundationModelsEvent[] = [];
    bridgeOver(mod).run({ messages: [] }, (e) => events.push(e));
    expect(events).toEqual([{ type: "error", code: "internal", retryable: false, message: "Apple's model could not start: not linked" }]);
  });
});

describe("Settings with Apple's on-device model", () => {
  it("offers the model only where the app has it", async () => {
    await mount(<SettingsScreen />);
    await screen.findByText("Add test provider");
    expect(screen.queryByText("Add Apple on-device model")).toBeNull();
    // Neither Apple's model, MLX nor the image engine is in this test build: each This build row says so.
    expect(await screen.findAllByText("not in this build")).toHaveLength(3);
    expect(screen.getByText("Apple on-device model")).toBeTruthy();
  });

  it("adds it as the default, reports it on this iPhone, and shows This build", async () => {
    const { runtime } = await mount(<SettingsScreen />, { foundationModels: scripted({ availability: "available", contextSize: 4096 }, () => []) });
    expect(await screen.findByText("available · context 4,096 tokens")).toBeTruthy();
    await press("Add Apple on-device model");
    expect(await screen.findByText("Available · 1 model")).toBeTruthy();
    expect(screen.getAllByText("Apple on-device model")).toHaveLength(2); // the provider, and the This build row
    expect(screen.getByText("On this iPhone")).toBeTruthy();
    expect(screen.getByText(/apple-on-device · context 4,096 tokens/)).toBeTruthy();
    const [p] = await runtime.store.listProviderConfigs();
    expect(p).toMatchObject({ kind: "apple-foundation", enabled: true });
    expect((await runtime.settings()).default_provider_id).toBe(p!.id);
    expect(screen.queryByText("Add Apple on-device model")).toBeNull();
  });

  it.each([
    ["device-not-eligible", "not available: this device can't run Apple Intelligence"],
    ["apple-intelligence-off", "not available: turn on Apple Intelligence in the iPhone's Settings"],
    ["model-not-ready", "getting ready: the model is still downloading"],
  ])("This build explains %s", async (reason, text) => {
    await mount(<SettingsScreen />, { foundationModels: scripted({ availability: "unavailable", reason }, () => []) });
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it("the structured-output test shows the checked reply", async () => {
    const reply = { name: "Hall of Frost", description: "A still room.", mood: "calm", rating: 4, tags: ["ice"], outdoors: false };
    let asked: { schema?: { "x-order"?: string[] } } = {};
    const bridge = scripted({ availability: "available" }, (req) => {
      asked = req as typeof asked;
      return [{ type: "structured", json: JSON.stringify(reply) }, { type: "done", finishReason: "stop" }];
    });
    const { runtime } = await mount(<SettingsScreen />, { foundationModels: bridge });
    await runtime.saveProvider({ kind: "apple-foundation", display_name: "Apple on-device model", endpoint: "", enabled: true, options: {} });
    await press("Check again");
    await screen.findByRole("button", { name: "Test structured output" });
    await press("Test structured output");
    expect(await screen.findByText(/"name": "Hall of Frost"/)).toBeTruthy();
    expect(asked.schema?.["x-order"]).toEqual(["name", "description", "mood", "rating", "tags", "outdoors"]);
  });

  it("the structured-output test reports a reply that breaks the schema", async () => {
    const bridge = scripted({ availability: "available" }, () => [{ type: "structured", json: JSON.stringify({ name: "x" }) }, { type: "done", finishReason: "stop" }]);
    const { runtime } = await mount(<SettingsScreen />, { foundationModels: bridge });
    await runtime.saveProvider({ kind: "apple-foundation", display_name: "Apple on-device model", endpoint: "", enabled: true, options: {} });
    await press("Check again");
    await screen.findByRole("button", { name: "Test structured output" });
    await press("Test structured output");
    expect(await screen.findByText(/does not match the schema \(\$: missing "description"\)/)).toBeTruthy();
  });
});

describe("Command with Apple's on-device model", () => {
  it("streams a reply on the phone and saves it", async () => {
    const bridge = scripted({ availability: "available" }, () => [
      { type: "text", delta: "Snow " }, { type: "text", delta: "falls." }, { type: "done", finishReason: "stop" },
    ]);
    const { runtime } = await mount(<CommandScreen />, { foundationModels: bridge });
    const c = await runtime.saveProvider({ kind: "apple-foundation", display_name: "Apple on-device model", endpoint: "", enabled: true, options: {} });
    await runtime.store.setSetting("default_provider_id", c.id);
    await fireEvent.changeText(await screen.findByLabelText("Message"), "Weather?");
    await press("Send");
    expect(await screen.findByText("Snow falls.")).toBeTruthy();
    await waitFor(async () => {
      const conv = (await runtime.store.listConversations())[0]!;
      expect((await runtime.store.listMessages(conv.id)).at(-1)).toMatchObject({ content: "Snow falls.", model_id: "apple-on-device", status: "complete" });
    });
  });
});

describe("Tools with Apple's on-device model", () => {
  it("a call from the model waits for approval, runs, and its result goes back to the model", async () => {
    const answers: string[] = [];
    let sent: { tools?: { name: string }[] } | null = null;
    const bridge = scripted({ availability: "available" }, (req) => {
      sent = req as typeof sent;
      return [
        { type: "tool-call", callId: "fm-c1", name: "remember", arguments: JSON.stringify({ content: "Skis on weekends." }) },
        { type: "text", delta: "Noted for your review." },
        { type: "done", finishReason: "stop" },
      ];
    }, answers);
    const { runtime } = await mount(<CommandScreen />, { foundationModels: bridge });
    const c = await runtime.saveProvider({ kind: "apple-foundation", display_name: "Apple on-device model", endpoint: "", enabled: true, options: {} });
    await runtime.store.setSetting("default_provider_id", c.id);
    await fireEvent.changeText(await screen.findByLabelText("Message"), "I ski on weekends.");
    await press("Send");
    const card = await screen.findByLabelText("Approve Propose a memory?");
    expect(sent!.tools!.map((t) => t.name)).toEqual(["current_time", "memory_search", "remember", "forget_memory"]);
    fireEvent.press(within(card).getByRole("button", { name: "Allow once" }));
    expect(await screen.findByText("Noted for your review.")).toBeTruthy();
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatch(/^Proposed\./);
    expect(await runtime.store.listMemories()).toMatchObject([{ content: "Skis on weekends.", origin: "inferred", review_status: "pending" }]);
    expect(screen.getByLabelText("Tool Propose a memory: ran")).toBeTruthy();
  });
});
