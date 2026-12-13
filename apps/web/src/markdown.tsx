/* A small, safe Markdown renderer for model replies (ported from the Python
   prototype). It produces React elements, never HTML strings, so text from a model
   cannot inject markup. Only http(s) links are made; images are never loaded.
   Supports headings, paragraphs, bold, italic, strikethrough, inline code, fenced
   code (with Copy), lists (with nesting), blockquotes, tables, rules and links.
   <think>…</think> reasoning is shown collapsed. Incomplete input (streaming) is fine. */

import { type ReactNode, useState } from "react";

type Make = (m: RegExpExecArray, k: string) => ReactNode;

const link = (href: string, children: ReactNode, k: string) => (
  <a key={k} href={href} target="_blank" rel="noopener noreferrer">{children}</a>
);

const INLINE: { re: RegExp; make: Make }[] = [
  { re: /`([^`\n]+)`/, make: (m, k) => <code key={k}>{m[1]}</code> },
  { re: /\*\*(?=\S)([^\n]*?\S)\*\*/, make: (m, k) => <strong key={k}>{inline(m[1]!, k)}</strong> },
  { re: /__(?=\S)([^\n]*?\S)__/, make: (m, k) => <strong key={k}>{inline(m[1]!, k)}</strong> },
  { re: /~~(?=\S)([^\n]*?\S)~~/, make: (m, k) => <del key={k}>{inline(m[1]!, k)}</del> },
  { re: /\*(?=[^\s*])([^*\n]*?[^\s*])\*/, make: (m, k) => <em key={k}>{inline(m[1]!, k)}</em> },
  { re: /(?<![\w])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\w])/, make: (m, k) => <em key={k}>{inline(m[1]!, k)}</em> },
  { re: /!?\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/, make: (m, k) => link(m[2]!, inline(m[1]!, k), k) },
  { re: /https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"]/, make: (m, k) => link(m[0], m[0], k) },
];

/* Earliest match wins; on a tie, the earlier pattern (code first). */
export function inline(text: string, keyPrefix = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  let n = 0;
  while (text) {
    let best: { make: Make; m: RegExpExecArray } | null = null;
    for (const p of INLINE) {
      const m = p.re.exec(text);
      if (m && (!best || m.index < best.m.index)) best = { make: p.make, m };
    }
    if (!best) {
      out.push(text);
      break;
    }
    if (best.m.index) out.push(text.slice(0, best.m.index));
    out.push(best.make(best.m, `${keyPrefix}.${n++}`));
    text = text.slice(best.m.index + best.m[0].length);
  }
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

const cells = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [label, setLabel] = useState("Copy");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setLabel("Copied");
    } catch {
      setLabel("Copy failed");
    }
    setTimeout(() => setLabel("Copy"), 1500);
  };
  return (
    <div className="code-block">
      <div className="code-head">
        <span>{lang || "code"}</span>
        <button className="code-copy" type="button" title="Copy code" onClick={copy}>{label}</button>
      </div>
      <pre><code>{code}</code></pre>
    </div>
  );
}

function list(lines: string[], start: number, ordered: boolean, key: string): [ReactNode, number] {
  const re = ordered ? RE.ol : RE.ul;
  const first = re.exec(lines[start]!)!;
  const baseIndent = first[1]!.length;
  const items: ReactNode[][] = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i]!;
    const m = re.exec(line);
    if (m && m[1]!.length <= baseIndent + 1) {
      items.push(inline(ordered ? m[3]! : m[2]!, `${key}.${items.length}`));
      i++;
      continue;
    }
    const nu = RE.ul.exec(line);
    const no = RE.ol.exec(line);
    const nested = nu && nu[1]!.length > baseIndent ? false : no && no[1]!.length > baseIndent ? true : null;
    const current = items[items.length - 1];
    if (current && nested !== null) {
      const [sub, next] = list(lines, i, nested, `${key}.${items.length}.sub${i}`);
      current.push(sub);
      i = next;
      continue;
    }
    if (current && line.trim() && /^\s{2,}/.test(line)) {
      current.push(<br key={`br${i}`} />, ...inline(line.trim(), `${key}.c${i}`));
      i++;
      continue;
    }
    break;
  }
  const lis = items.map((children, n) => <li key={n}>{children}</li>);
  const el = ordered
    ? <ol key={key} {...(first[2] !== "1" ? { start: Number(first[2]) } : {})}>{lis}</ol>
    : <ul key={key}>{lis}</ul>;
  return [el, i];
}

function blocks(text: string, prefix = "b"): ReactNode[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  const k = () => `${prefix}${out.length}`;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    let m = RE.fence.exec(line);
    if (m) {
      const fence = m[1]!;
      const body: string[] = [];
      i++;
      while (i < lines.length && !(lines[i]!.trim().startsWith(fence[0]!.repeat(3)) && RE.fence.test(lines[i]!))) body.push(lines[i++]!);
      i++; // closing fence (absent while streaming)
      out.push(<CodeBlock key={k()} lang={m[2]!} code={body.join("\n")} />);
      continue;
    }
    if ((m = RE.heading.exec(line))) {
      const level = Math.min(m[1]!.length + 1, 6);
      const H = `h${level}` as "h2";
      out.push(<H key={k()}>{inline(m[2]!, k())}</H>);
      i++;
      continue;
    }
    if (RE.hr.test(line)) {
      out.push(<hr key={k()} />);
      i++;
      continue;
    }
    if (RE.quote.test(line)) {
      const body: string[] = [];
      while (i < lines.length && RE.quote.test(lines[i]!)) body.push(RE.quote.exec(lines[i++]!)![1]!);
      const key = k();
      out.push(<blockquote key={key}>{blocks(body.join("\n"), `${key}q`)}</blockquote>);
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && RE.tableSep.test(lines[i + 1]!)) {
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim()) rows.push(cells(lines[i++]!));
      const key = k();
      out.push(
        <div className="table-wrap" key={key}>
          <table>
            <thead><tr>{head.map((c, j) => <th key={j}>{inline(c, `${key}h${j}`)}</th>)}</tr></thead>
            <tbody>{rows.map((r, ri) => <tr key={ri}>{head.map((_, j) => <td key={j}>{inline(r[j] ?? "", `${key}r${ri}c${j}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (RE.ul.test(line) || RE.ol.test(line)) {
      const [el, next] = list(lines, i, !RE.ul.test(line), k());
      out.push(el);
      i = next;
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length && lines[i]!.trim() && !RE.fence.test(lines[i]!) && !RE.heading.test(lines[i]!) &&
      !RE.quote.test(lines[i]!) && !RE.ul.test(lines[i]!) && !RE.ol.test(lines[i]!) && !(para.length && RE.hr.test(lines[i]!))
    ) para.push(lines[i++]!);
    if (!para.length) para.push(lines[i++]!);
    const key = k();
    out.push(<p key={key}>{para.flatMap((l, n) => (n ? [<br key={`br${n}`} />, ...inline(l, `${key}.${n}`)] : inline(l, `${key}.${n}`)))}</p>);
  }
  return out;
}

/* Split off <think>…</think> reasoning (possibly unterminated while streaming). */
export function splitReasoning(text: string) {
  const m = /^\s*<think>([\s\S]*?)(<\/think>|$)/.exec(text);
  if (!m) return { reasoning: null, answer: text, thinking: false };
  return { reasoning: m[1]!.trim(), answer: text.slice(m[0].length), thinking: !m[2] };
}

export function Markdown({ text }: { text: string }) {
  const { reasoning, answer, thinking } = splitReasoning(text);
  return (
    <>
      {reasoning !== null && (
        <details className="reasoning">
          <summary>{thinking ? "Reasoning…" : "Reasoning"}</summary>
          <div className="reasoning-body">{blocks(reasoning, "r")}</div>
        </details>
      )}
      {blocks(answer)}
    </>
  );
}
