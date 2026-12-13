/* A small, safe Markdown renderer for model replies.

   It builds DOM nodes directly (via h()), never HTML strings, so text from a
   model can't inject markup or scripts. Links are only allowed for http(s).
   Supports: headings, paragraphs, bold, italic, strikethrough, inline code,
   fenced code blocks (with Copy), bullet and numbered lists (one level of
   nesting), blockquotes, tables, horizontal rules, and links.
   Reasoning blocks (<think>…</think>) are shown as a collapsed panel.
   Incomplete input — as during streaming — renders without errors. */
"use strict";

const Markdown = (() => {
  const INLINE = [
    { re: /`([^`\n]+)`/, make: m => h("code", {}, m[1]) },
    { re: /\*\*(?=\S)([^\n]*?\S)\*\*/, make: m => h("strong", {}, inline(m[1])) },
    { re: /__(?=\S)([^\n]*?\S)__/, make: m => h("strong", {}, inline(m[1])) },
    { re: /~~(?=\S)([^\n]*?\S)~~/, make: m => h("del", {}, inline(m[1])) },
    { re: /\*(?=[^\s*])([^*\n]*?[^\s*])\*/, make: m => h("em", {}, inline(m[1])) },
    { re: /(?<![\w])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\w])/, make: m => h("em", {}, inline(m[1])) },
    { re: /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/, make: m => link(m[2], inline(m[1])) },
    { re: /https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"]/, make: m => link(m[0], m[0]) },
  ];

  function link(href, children) {
    return h("a", { href, target: "_blank", rel: "noopener noreferrer" }, children);
  }

  /* Earliest match wins; on a tie, the earlier pattern (code first). */
  function inline(text) {
    const out = [];
    while (text) {
      let best = null;
      for (const p of INLINE) {
        const m = p.re.exec(text);
        if (m && (!best || m.index < best.m.index)) best = { p, m };
      }
      if (!best) { out.push(text); break; }
      if (best.m.index) out.push(text.slice(0, best.m.index));
      out.push(best.p.make(best.m));
      text = text.slice(best.m.index + best.m[0].length);
    }
    return out;
  }

  /* Paragraph text keeps single line breaks. */
  function inlineLines(lines) {
    const out = [];
    lines.forEach((l, i) => { if (i) out.push(h("br")); out.push(...inline(l)); });
    return out;
  }

  const RE = {
    fence: /^\s*(```+|~~~+)\s*([\w+#.-]*)\s*$/,
    heading: /^(#{1,6})\s+(.*?)\s*#*\s*$/,
    hr: /^\s*([-*_])(\s*\1){2,}\s*$/,
    quote: /^\s*>\s?(.*)$/,
    ul: /^(\s*)[-*+]\s+(.*)$/,
    ol: /^(\s*)(\d{1,9})[.)]\s+(.*)$/,
    tableSep: /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/,
  };

  const cells = line => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => c.trim());

  function codeBlock(lang, code) {
    const copy = h("button", { class: "code-copy", type: "button", title: "Copy code" }, "Copy");
    copy.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(code); copy.textContent = "Copied"; }
      catch { copy.textContent = "Copy failed"; }
      setTimeout(() => (copy.textContent = "Copy"), 1500);
    });
    return h("div", { class: "code-block" },
      h("div", { class: "code-head" }, h("span", {}, lang || "code"), copy),
      h("pre", {}, h("code", {}, code)));
  }

  function list(lines, i, ordered) {
    const re = ordered ? RE.ol : RE.ul;
    const first = lines[i].match(re);
    const baseIndent = first[1].length;
    const attrs = ordered && first[2] !== "1" ? { start: first[2] } : {};
    const el = h(ordered ? "ol" : "ul", attrs);
    let item = null;
    while (i < lines.length) {
      const line = lines[i];
      const m = line.match(re);
      if (m && m[1].length <= baseIndent + 1) {
        item = h("li", {}, inline(ordered ? m[3] : m[2]));
        el.append(item);
        i++;
        continue;
      }
      // nested list under the current item
      const nestedUl = line.match(RE.ul), nestedOl = line.match(RE.ol);
      const nested = nestedUl && nestedUl[1].length > baseIndent ? false : nestedOl && nestedOl[1].length > baseIndent ? true : null;
      if (item && nested !== null) {
        const [sub, next] = list(lines, i, nested);
        item.append(sub);
        i = next;
        continue;
      }
      // indented continuation of the current item
      if (item && line.trim() && /^\s{2,}/.test(line)) {
        item.append(h("br"), ...inline(line.trim()));
        i++;
        continue;
      }
      break;
    }
    return [el, i];
  }

  function blocks(text) {
    const lines = text.replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }

      let m = line.match(RE.fence);
      if (m) {
        const fence = m[1], body = [];
        i++;
        while (i < lines.length && !(lines[i].trim().startsWith(fence[0].repeat(3)) && RE.fence.test(lines[i]))) body.push(lines[i++]);
        i++; // closing fence (absent while streaming — fine)
        out.push(codeBlock(m[2], body.join("\n")));
        continue;
      }
      if ((m = line.match(RE.heading))) {
        out.push(h("h" + Math.min(m[1].length + 1, 6), {}, inline(m[2])));
        i++;
        continue;
      }
      if (RE.hr.test(line)) { out.push(h("hr")); i++; continue; }
      if (RE.quote.test(line)) {
        const body = [];
        while (i < lines.length && RE.quote.test(lines[i])) body.push(lines[i++].match(RE.quote)[1]);
        out.push(h("blockquote", {}, blocks(body.join("\n"))));
        continue;
      }
      if (line.includes("|") && i + 1 < lines.length && RE.tableSep.test(lines[i + 1])) {
        const head = cells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(cells(lines[i++]));
        out.push(h("div", { class: "table-wrap" }, h("table", {},
          h("thead", {}, h("tr", {}, head.map(c => h("th", {}, inline(c))))),
          h("tbody", {}, rows.map(r => h("tr", {}, head.map((_, j) => h("td", {}, inline(r[j] || "")))))))));
        continue;
      }
      if (RE.ul.test(line) || RE.ol.test(line)) {
        const [el, next] = list(lines, i, !RE.ul.test(line));
        out.push(el);
        i = next;
        continue;
      }
      const para = [];
      while (i < lines.length && lines[i].trim() && !RE.fence.test(lines[i]) && !RE.heading.test(lines[i]) &&
             !RE.quote.test(lines[i]) && !RE.ul.test(lines[i]) && !RE.ol.test(lines[i]) &&
             !(para.length && RE.hr.test(lines[i]))) {
        para.push(lines[i++]);
      }
      if (!para.length) para.push(lines[i++]);
      out.push(h("p", {}, inlineLines(para)));
    }
    return out;
  }

  /* Split off <think>…</think> reasoning (possibly unterminated while streaming). */
  function splitReasoning(text) {
    const m = text.match(/^\s*<think>([\s\S]*?)(<\/think>|$)/);
    if (!m) return { reasoning: null, answer: text, thinking: false };
    return { reasoning: m[1].trim(), answer: text.slice(m[0].length), thinking: !m[2] };
  }

  function render(text) {
    const { reasoning, answer, thinking } = splitReasoning(text || "");
    const out = [];
    if (reasoning !== null) {
      out.push(h("details", { class: "reasoning" },
        h("summary", {}, thinking ? "Reasoning…" : "Reasoning"),
        h("div", { class: "reasoning-body" }, blocks(reasoning))));
    }
    out.push(...blocks(answer));
    return out;
  }

  return { render, inline, splitReasoning };
})();
