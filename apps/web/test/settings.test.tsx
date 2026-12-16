import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mountApp } from "./harness.tsx";

const sse = (pieces: string[]) =>
  new Response(new ReadableStream({
    start(c) {
      const enc = new TextEncoder();
      for (const p of pieces) c.enqueue(enc.encode(`data: ${JSON.stringify({ model: "qwen-test", choices: [{ delta: { content: p } }] })}\n\n`));
      c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`));
      c.close();
    },
  }), { status: 200, headers: { "content-type": "text/event-stream" } });

const lmStudio: typeof fetch = async (input) => {
  const url = String(input);
  if (url.endsWith("/models")) return Response.json({ data: [{ id: "qwen-test" }] });
  if (url.endsWith("/chat/completions")) return sse(["Local ", "reply."]);
  return new Response("not found", { status: 404 });
};

describe("Settings (acceptance 17, 12, 13)", () => {
  it("first run: every network switch is off and there are no providers", async () => {
    await mountApp({ hash: "#/settings" });
    const switches = await screen.findAllByRole("switch");
    expect(switches.map((s) => (s as HTMLInputElement).checked)).toEqual([false, false, false]); // progress tracking, local network, internet
    expect(screen.getByText(/No provider yet/)).toBeTruthy();
    expect(screen.getByText("Offline")).toBeTruthy();
  });

  it("adding the test provider shows its status and capabilities", async () => {
    await mountApp({ hash: "#/settings" });
    fireEvent.click(await screen.findByRole("button", { name: "Add test provider" }));
    const card = await screen.findByRole("article", { name: "Test provider (not AI)" });
    await waitFor(() => expect(within(card).getByTestId("provider-status").textContent).toBe("Available · 1 model"));
    expect(card.textContent).toContain("fortress-mock");
    expect(card.textContent).toContain("context 4,096 tokens");
    expect(card.textContent).toContain("tools");
    expect(card.textContent).toContain("On this device");
    expect((within(card).getByRole("radio") as HTMLInputElement).checked).toBe(true);
  });

  it("a local server is blocked while Local network is off, with no request made", async () => {
    const { fetchSpy } = await mountApp({ hash: "#/settings", fetch: lmStudio });
    fireEvent.click(await screen.findByRole("button", { name: "Add a model server…" }));
    const form = screen.getByRole("form", { name: "Add a model server" });
    expect(form.textContent).toContain("Counts as: Local network");
    fireEvent.click(within(form).getByRole("button", { name: "Add server" }));
    const card = await screen.findByRole("article", { name: "LM Studio" });
    await waitFor(() => expect(within(card).getByTestId("provider-status").textContent).toBe("Blocked by your network settings"));
    expect(fetchSpy).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByLabelText("Audit events").textContent).toContain("Blocked GET http://localhost:1234/v1/models"));
  });

  it("switching Local network on lets the server answer, and the requests are audited", async () => {
    const { fetchSpy, runtime } = await mountApp({ hash: "#/settings", fetch: lmStudio });
    await runtime.saveProvider({ kind: "openai-compatible", display_name: "LM Studio", endpoint: "http://localhost:1234/v1", enabled: true, options: {} });
    fireEvent.click(await screen.findByRole("switch", { name: /Local network/ }));
    const card = await screen.findByRole("article", { name: "LM Studio" });
    await waitFor(() => expect(within(card).getByTestId("provider-status").textContent).toBe("Available · 1 model"));
    expect(screen.getByText("Local network", { selector: ".status-val" })).toBeTruthy();
    fireEvent.click(within(card).getByRole("radio"));

    location.hash = "#/command";
    fireEvent.change(await screen.findByLabelText("Message"), { target: { value: "Hello local" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(document.querySelector(".msg.assistant:not(.streaming) .body")?.textContent).toBe("Local reply."));
    expect(fetchSpy.mock.calls.map((c) => String(c[0]))).toContain("http://localhost:1234/v1/chat/completions");
    const audit = await runtime.store.listAudit(50);
    expect(audit.some((a) => a.detail.purpose === "provider:generate" && a.detail.outcome === "sent")).toBe(true);
  });

  it("import shows a preview, rejects a bad file without changes, and merges a good one", async () => {
    const { runtime, store } = await mountApp({ hash: "#/settings" });
    const c = await runtime.conversations.create("Kept");
    const bytes = await runtime.exportBundle();
    await store.wipe();
    const input = await screen.findByLabelText("Import file");

    fireEvent.change(input, { target: { files: [new File(["not a zip"], "bad.fortress")] } });
    expect(await screen.findByText(/not a Fortress export/)).toBeTruthy();
    expect(await store.listConversations()).toEqual([]);

    fireEvent.change(input, { target: { files: [new File([bytes as BlobPart], "good.fortress")] } });
    const preview = await screen.findByLabelText("Import preview");
    expect(preview.textContent).toContain("1 conversation,");
    fireEvent.click(within(preview).getByRole("button", { name: "Import" }));
    expect(await screen.findByText(/conversations 1 new/)).toBeTruthy();
    expect((await store.listConversations()).map((x) => x.id)).toEqual([c.id]);
  });

  it("delete all data needs the word typed first", async () => {
    const { runtime, store } = await mountApp({ hash: "#/settings" });
    await runtime.conversations.create("Gone soon");
    fireEvent.click(await screen.findByRole("button", { name: "Delete all data…" }));
    const confirm = screen.getByRole("button", { name: "Delete everything" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Type delete to confirm"), { target: { value: "delete" } });
    fireEvent.click(confirm);
    await waitFor(async () => expect(await store.listConversations()).toEqual([]));
    expect(await screen.findByText("All data was deleted.")).toBeTruthy();
  });
});

describe("Clearing the audit log (web)", () => {
  it("asks first, keeps the last export's record, and records that it was cleared", async () => {
    const { runtime } = await mountApp({
      hash: "#/settings",
      seed: async (r) => {
        await r.audit("egress", { url: "http://127.0.0.1:1234/v1/models", method: "GET", purpose: "provider:discover", locality: "local-network", outcome: "sent", status: 200 });
        await r.audit("data", { action: "export", counts: {} });
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Clear audit log…" }));
    const dialog = screen.getByRole("alertdialog", { name: "Confirm clearing the audit log" });
    expect(within(dialog).getByText(/except the record of your last export/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear audit log" }));
    expect(await screen.findByText("Audit log cleared: 1 entry deleted.")).toBeTruthy();
    expect((await runtime.store.listAudit(10)).map((e) => e.detail.action)).toEqual(["audit-cleared", "export"]);
    expect(await screen.findByText(/Audit log cleared by you \(1 entry deleted/)).toBeTruthy();
  });
});
