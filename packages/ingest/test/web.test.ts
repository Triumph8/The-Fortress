/* Reading the web for one message (contracts/web-spec.md §2–§3), against a scripted gateway. */
import type { DownloadSink, Egress, EgressFailure, EgressRequest } from "@fortress/core";
import { describe, expect, it } from "vitest";
import { createWebResearcher, pageBlocks, wikipediaApi, wikipediaBlocks } from "../src/index.ts";

const never = { aborted: false, addEventListener() {}, removeEventListener() {} };
const enc = (s: string) => new TextEncoder().encode(s);

/* Answers by URL; records every request. A URL with no answer fails like an unreachable server. */
function gateway(json: Record<string, unknown>, pages: Record<string, Uint8Array | EgressFailure> = {}, blocked = false) {
  const requests: EgressRequest[] = [];
  const fail = (code: EgressFailure["code"], message: string): EgressFailure => ({ ok: false, code, message, locality: "internet" });
  const egress: Egress = {
    async json(req) {
      requests.push(req);
      if (blocked) return fail("policy-blocked", "Internet is switched off.");
      const key = Object.keys(json).find((k) => req.url.includes(k));
      return key ? { ok: true, data: json[key] } : fail("network", "unreachable");
    },
    async download(req, sink: DownloadSink) {
      requests.push(req);
      const page = pages[req.url];
      if (!page) return fail("network", "unreachable");
      if (!(page instanceof Uint8Array)) return page;
      try {
        for (let i = 0; i < page.length; i += 4096) await sink.write(page.subarray(i, i + 4096));
      } catch {
        return fail("network", "The download stopped.");
      }
      return { ok: true, bytes: page.length };
    },
    sse: async () => fail("network", "unused"),
    exchange: async () => fail("network", "unused"),
  };
  return { egress, requests };
}

const HASTINGS = [
  "The Battle of Hastings was fought on 14 October 1066 between the Norman-French army of William, the Duke of Normandy, and an English army under King Harold Godwinson.",
  "",
  "== Background ==",
  "Edward the Confessor died childless in January 1066.",
  "",
  "== Battle ==",
  "Harold was killed at Hastings, probably by an arrow, and William's army won the battle.",
  "",
  "== See also ==",
  "List of battles",
].join("\n");

const search = (titles: string[]) => ({ query: { search: titles.map((title) => ({ title })) } });
const extract = (title: string, text: string) => ({
  query: { pages: [{ title, extract: text, fullurl: `https://en.wikipedia.org/wiki/${title.replace(/ /g, "_")}` }] },
});

describe("Wikipedia", () => {
  it("searches the message's words, reads each article found, and keeps the best passages with their pages", async () => {
    const { egress, requests } = gateway({
      "list=search": search(["Battle of Hastings", "Harold Godwinson"]),
      "titles=Battle%20of%20Hastings": extract("Battle of Hastings", HASTINGS),
      "titles=Harold%20Godwinson": extract("Harold Godwinson", "Harold Godwinson was the last crowned Anglo-Saxon English king."),
    });
    const f = await createWebResearcher(egress).research("Who won the Battle of Hastings?", never);
    expect(f).toMatchObject({ mode: "wikipedia", query: "won battle hastings", blocked: false, problems: [] });
    expect(f.sources.map((s) => [s.title, s.site, s.url])).toEqual([
      ["Battle of Hastings", "Wikipedia", "https://en.wikipedia.org/wiki/Battle_of_Hastings"],
      ["Harold Godwinson", "Wikipedia", "https://en.wikipedia.org/wiki/Harold_Godwinson"],
    ]);
    expect(f.passages[0]!.text).toContain("William's army won the battle");
    expect(f.passages.every((p) => p.heading !== "See also")).toBe(true);
    expect(requests.map((r) => [r.purpose, r.method])).toEqual([["web:search", "GET"], ["web:read", "GET"], ["web:read", "GET"]]);
    expect(requests[0]!.url).toBe(wikipediaApi("en", { action: "query", list: "search", srsearch: "won battle hastings", srlimit: "3", srprop: "" }));
    expect(requests[0]!.url).toMatch(/^https:\/\/en\.wikipedia\.org\/w\/api\.php\?action=query&list=search&srsearch=won%20battle%20hastings&srlimit=3&srprop=&format=json&formatversion=2&origin=\*$/);
  });

  it("nothing found, nothing to search for, and a switched-off Internet are told apart", async () => {
    const none = await createWebResearcher(gateway({ "list=search": search([]) }).egress).research("zzqx flurble", never);
    expect(none).toMatchObject({ passages: [], blocked: false, problems: ["Wikipedia has no article matching “zzqx flurble”."] });

    const { egress, requests } = gateway({});
    const empty = await createWebResearcher(egress).research("What is it?", never);
    expect(empty.problems).toEqual(["The message has no words to search for."]);
    expect(requests).toHaveLength(0);

    const off = await createWebResearcher(gateway({}, {}, true).egress).research("Battle of Hastings", never);
    expect(off.blocked).toBe(true);
  });

  it("an extract is split at its headings, without the reference sections", () => {
    expect(wikipediaBlocks(HASTINGS).map((b) => b.heading)).toEqual(["", "Background", "Battle"]);
  });
});

describe("links in the message", () => {
  const PAGE = `<!doctype html><html><head><title>Sourdough basics</title><style>p{}</style></head><body>
    <nav><a href="/">Home</a> Menu Login</nav>
    <main><h1>Sourdough basics</h1><p>Feed the starter with equal weights of flour and water.</p>
    <h2>Baking</h2><p>Bake at 230 &deg;C for 40 minutes &amp; let it cool.</p><form><button>Subscribe</button></form></main>
    <footer>Copyright</footer></body></html>`;

  it("reads the linked pages instead of searching, keeping the main content only", async () => {
    const { egress, requests } = gateway({}, { "https://bread.example/sourdough": enc(PAGE) });
    const f = await createWebResearcher(egress).research("How hot should I bake it? https://bread.example/sourdough", never);
    expect(f).toMatchObject({ mode: "links", query: null, problems: [] });
    expect(f.sources).toEqual([{ title: "Sourdough basics", url: "https://bread.example/sourdough", site: "bread.example" }]);
    const text = f.passages.map((p) => p.text).join(" ");
    expect(text).toContain("230 °C for 40 minutes & let it cool");
    expect(text).not.toMatch(/Menu|Login|Copyright|Subscribe/);
    expect(requests.map((r) => r.purpose)).toEqual(["web:read"]);
  });

  it("plain http, PDFs, pages over 5 MB and unreachable pages are reported, not read", async () => {
    const big = new Uint8Array(5 * 1024 * 1024 + 1).fill(0x61);
    const { egress, requests } = gateway({}, {
      "https://a.example/file.pdf": enc("%PDF-1.7 ..."),
      "https://b.example/huge": big,
    });
    const f = await createWebResearcher(egress).research("Compare http://old.example/x https://a.example/file.pdf https://b.example/huge", never);
    expect(f.passages).toEqual([]);
    expect(f.problems).toEqual([
      "http://old.example/x was not read: only https:// pages are.",
      "a.example: this is a PDF, not a web page. Download it and import it into the Library to use it.",
      "b.example: the page is larger than 5 MB, so it is a file rather than a page. Import it into the Library instead.",
    ]);
    expect(requests).toHaveLength(2); // the http address was never requested

    const gone = await createWebResearcher(gateway({}).egress).research("https://gone.example/", never);
    expect(gone.problems).toEqual(["gone.example could not be read: unreachable"]);
  });

  it("a page without <main> or <article> is read whole; plain text is read as it is", () => {
    expect(pageBlocks("<html><head><title>T</title></head><body><p>One.</p><p>Two.</p></body></html>")).toEqual({
      title: "T", blocks: [{ text: "One.\n\nTwo.", page: null, heading: "" }],
    });
  });
});
