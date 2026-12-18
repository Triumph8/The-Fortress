/* Reading the web for one message (contracts/web-spec.md, D22). Every request goes through the
   gateway it is given, so the Internet switch, the audit log and the redirect rules apply; this
   file only decides what to ask for and turns the answers into passages. */

import {
  type CancelSignal, chunkBlocks, type Egress, rankWebPassages, searchTerms, type TextBlock, WEB_SEARCH_RESULTS, type WebFindings,
  type WebPassage, type WebResearcher, type WebSource, webUrls,
} from "@fortress/core";
import { htmlToBlocks } from "./formats.ts";
import { decodeText } from "./text.ts";

/* A web page larger than this is not read (5 MB): it is a file, not a page. */
export const MAX_PAGE_BYTES = 5 * 1024 * 1024;
/* Web passages are smaller than library ones, so more pages fit a small model's context. */
const CHUNK = { maxChars: 1200, overlapChars: 150 };
const TIMEOUT = 20_000;

export interface WebResearcherOptions {
  /* Wikipedia's language edition: "en" unless set. */
  language?: string;
}

const host = (url: string) => {
  const m = /^https?:\/\/([^/?#:]+)/i.exec(url);
  return (m?.[1] ?? url).replace(/^www\./i, "");
};

export function wikipediaApi(language: string, params: Record<string, string>): string {
  // origin=* lets the browser harness read the answer (CORS); the phone ignores it.
  const q = Object.entries({ ...params, format: "json", formatversion: "2", origin: "*" })
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
  return `https://${language}.wikipedia.org/w/api.php?${q}`;
}

/* A plain-text Wikipedia extract (exsectionformat=wiki) split into blocks at its "== Heading ==" lines. */
export function wikipediaBlocks(extract: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  let heading = "";
  let buf: string[] = [];
  const flush = () => {
    const text = buf.join("\n").trim();
    if (text) blocks.push({ text, page: null, heading });
    buf = [];
  };
  for (const line of extract.split("\n")) {
    const h = /^\s*(={2,6})\s*(.+?)\s*\1\s*$/.exec(line);
    if (h) {
      flush();
      heading = h[2]!;
      continue;
    }
    buf.push(line);
  }
  flush();
  // Lists of links and references say little on their own.
  return blocks.filter((b) => !/^(see also|references|external links|further reading|notes|bibliography|sources)$/i.test(b.heading));
}

/* The readable part of a page: <main> or <article> when the page marks one, without navigation. */
export function pageBlocks(html: string): { title: string | null; blocks: TextBlock[] } {
  const region = /<main\b[\s\S]*?<\/main\s*>/i.exec(html)?.[0] ?? /<article\b[\s\S]*?<\/article\s*>/i.exec(html)?.[0] ?? html;
  const cleaned = region.replace(/<(nav|header|footer|aside|form|button|select)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const r = htmlToBlocks(cleaned);
  const title = htmlToBlocks(html).title ?? r.firstHeading;
  return { title: title?.replace(/\s+/g, " ").trim() || null, blocks: r.blocks.map((b) => ({ ...b, text: b.text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim() })).filter((b) => b.text) };
}

const passages = (source: WebSource, blocks: TextBlock[]): WebPassage[] =>
  chunkBlocks(blocks, CHUNK).map((c) => ({ source, heading: c.heading, text: c.text }));

export function createWebResearcher(egress: Egress, opts: WebResearcherOptions = {}): WebResearcher {
  const language = opts.language ?? "en";

  async function readLink(url: string, signal: CancelSignal): Promise<{ passages: WebPassage[]; source?: WebSource; problem?: string }> {
    if (!/^https:\/\//i.test(url)) return { passages: [], problem: `${url} was not read: only https:// pages are.` };
    const parts: Uint8Array[] = [];
    let size = 0;
    let tooBig = false;
    const r = await egress.download({ url, method: "GET", purpose: "web:read", timeoutMs: TIMEOUT, signal }, {
      async write(chunk) {
        size += chunk.length;
        if (size > MAX_PAGE_BYTES) {
          tooBig = true;
          throw new Error("too big");
        }
        parts.push(chunk);
      },
    });
    if (tooBig) return { passages: [], problem: `${host(url)}: the page is larger than 5 MB, so it is a file rather than a page. Import it into the Library instead.` };
    // The conversation checks the Internet switch first, so a block here is about this address
    // (the home network, or a redirect off HTTPS): the gateway's message says which.
    if (!r.ok) return { passages: [], problem: `${host(url)} could not be read: ${r.message}` };
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const p of parts) {
      bytes.set(p, at);
      at += p.length;
    }
    if (String.fromCharCode(...bytes.subarray(0, 5)) === "%PDF-") return { passages: [], problem: `${host(url)}: this is a PDF, not a web page. Download it and import it into the Library to use it.` };
    const d = decodeText(bytes);
    if (!d) return { passages: [], problem: `${host(url)} did not send readable text.` };
    const looksHtml = /<(html|body|p|div|main|article)\b/i.test(d.text.slice(0, 20000));
    const { title, blocks } = looksHtml ? pageBlocks(d.text) : { title: null, blocks: [{ text: d.text, page: null, heading: "" }] };
    const source: WebSource = { title: title ?? host(url), url, site: host(url) };
    const ps = passages(source, blocks);
    return ps.length ? { passages: ps, source } : { passages: [], source, problem: `${host(url)}: no readable text was found on the page.` };
  }

  async function wikipedia(question: string, signal: CancelSignal): Promise<WebFindings> {
    const query = searchTerms(question);
    const findings: WebFindings = { mode: "wikipedia", query, sources: [], passages: [], problems: [], blocked: false };
    if (!query) return { ...findings, problems: ["The message has no words to search for."] };
    const found = await egress.json({
      url: wikipediaApi(language, { action: "query", list: "search", srsearch: query, srlimit: String(WEB_SEARCH_RESULTS), srprop: "" }),
      method: "GET", purpose: "web:search", timeoutMs: TIMEOUT, signal,
    });
    if (!found.ok) return found.code === "policy-blocked" ? { ...findings, blocked: true } : { ...findings, problems: [`Wikipedia could not be searched: ${found.message}`] };
    const titles = ((found.data as { query?: { search?: { title?: unknown }[] } }).query?.search ?? [])
      .map((s) => s.title).filter((t): t is string => typeof t === "string");
    if (!titles.length) return { ...findings, problems: [`Wikipedia has no article matching “${query}”.`] };
    const all: WebPassage[] = [];
    for (const title of titles) {
      if (signal.aborted) break;
      const page = await egress.json({
        url: wikipediaApi(language, { action: "query", prop: "extracts|info", inprop: "url", explaintext: "1", exsectionformat: "wiki", redirects: "1", titles: title }),
        method: "GET", purpose: "web:read", timeoutMs: TIMEOUT, signal,
      });
      if (!page.ok) {
        if (page.code === "policy-blocked") return { ...findings, blocked: true };
        findings.problems.push(`The Wikipedia article “${title}” could not be read: ${page.message}`);
        continue;
      }
      const p = (page.data as { query?: { pages?: { title?: string; extract?: string; fullurl?: string; missing?: boolean }[] } }).query?.pages?.[0];
      if (!p || p.missing || typeof p.extract !== "string") {
        findings.problems.push(`The Wikipedia article “${title}” has no text.`);
        continue;
      }
      const source: WebSource = {
        title: p.title ?? title,
        url: typeof p.fullurl === "string" ? p.fullurl : `https://${language}.wikipedia.org/wiki/${encodeURIComponent((p.title ?? title).replace(/ /g, "_"))}`,
        site: "Wikipedia",
      };
      findings.sources.push(source);
      all.push(...passages(source, wikipediaBlocks(p.extract)));
    }
    return { ...findings, passages: rankWebPassages(question, all) };
  }

  return {
    async research(question, signal) {
      const urls = webUrls(question);
      if (!urls.length) return wikipedia(question, signal);
      const findings: WebFindings = { mode: "links", query: null, sources: [], passages: [], problems: [], blocked: false };
      const all: WebPassage[] = [];
      for (const url of urls) {
        if (signal.aborted) break;
        const r = await readLink(url, signal);
        if (r.source) findings.sources.push(r.source);
        if (r.problem) findings.problems.push(r.problem);
        all.push(...r.passages);
      }
      return { ...findings, passages: rankWebPassages(question, all) };
    },
  };
}
