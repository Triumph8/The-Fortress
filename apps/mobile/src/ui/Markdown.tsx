/* A small, safe Markdown renderer for model replies, ported from the web app's (apps/web/src/
   markdown.tsx). It builds React Native elements, never HTML, so a reply cannot inject anything.
   Headings, paragraphs, bold, italic, strikethrough, inline code, fenced code, lists (nested),
   blockquotes, tables, rules and links. Links are shown with their address but never opened by
   the app (it makes no request of its own); the text can be selected and copied. Images are never
   loaded. <think>…</think> reasoning is folded away. Incomplete input (streaming) is fine. */
import { type ReactNode, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { color, font } from "./theme.ts";

type Make = (m: RegExpExecArray, k: string) => ReactNode;

const link = (label: ReactNode, href: string, k: string) => (
  <Text key={k} style={s.link} accessibilityHint={`Link to ${href}. Not opened by the app.`}>
    {label}
    {typeof label === "string" && label === href ? null : <Text style={s.href}>{` (${href})`}</Text>}
  </Text>
);

const INLINE: { re: RegExp; make: Make }[] = [
  { re: /`([^`\n]+)`/, make: (m, k) => <Text key={k} style={s.code}>{m[1]}</Text> },
  { re: /\*\*(?=\S)([^\n]*?\S)\*\*/, make: (m, k) => <Text key={k} style={s.bold}>{inline(m[1]!, k)}</Text> },
  { re: /__(?=\S)([^\n]*?\S)__/, make: (m, k) => <Text key={k} style={s.bold}>{inline(m[1]!, k)}</Text> },
  { re: /~~(?=\S)([^\n]*?\S)~~/, make: (m, k) => <Text key={k} style={s.strike}>{inline(m[1]!, k)}</Text> },
  { re: /\*(?=[^\s*])([^*\n]*?[^\s*])\*/, make: (m, k) => <Text key={k} style={s.italic}>{inline(m[1]!, k)}</Text> },
  { re: /(?<![\w])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\w])/, make: (m, k) => <Text key={k} style={s.italic}>{inline(m[1]!, k)}</Text> },
  { re: /!?\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/, make: (m, k) => link(inline(m[1]!, k), m[2]!, k) },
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

function list(lines: string[], start: number, ordered: boolean, key: string): [ReactNode, number] {
  const re = ordered ? RE.ol : RE.ul;
  const first = re.exec(lines[start]!)!;
  const baseIndent = first[1]!.length;
  const firstNumber = ordered ? Number(first[2]) : 1;
  const items: { text: ReactNode[]; nested: ReactNode[] }[] = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i]!;
    const m = re.exec(line);
    if (m && m[1]!.length <= baseIndent + 1) {
      items.push({ text: inline(ordered ? m[3]! : m[2]!, `${key}.${items.length}`), nested: [] });
      i++;
      continue;
    }
    const nu = RE.ul.exec(line);
    const no = RE.ol.exec(line);
    const nested = nu && nu[1]!.length > baseIndent ? false : no && no[1]!.length > baseIndent ? true : null;
    const current = items[items.length - 1];
    if (current && nested !== null) {
      const [sub, next] = list(lines, i, nested, `${key}.${items.length}.sub${i}`);
      current.nested.push(sub);
      i = next;
      continue;
    }
    if (current && line.trim() && /^\s{2,}/.test(line)) {
      current.text.push("\n", ...inline(line.trim(), `${key}.c${i}`));
      i++;
      continue;
    }
    break;
  }
  const el = (
    <View key={key} style={s.list} accessibilityRole="list">
      {items.map((it, n) => (
        <View key={n}>
          <View style={s.item}>
            <Text style={s.bullet}>{ordered ? `${firstNumber + n}.` : "•"}</Text>
            <Text style={[s.text, s.flex]}>{it.text}</Text>
          </View>
          {it.nested.length ? <View style={s.nested}>{it.nested}</View> : null}
        </View>
      ))}
    </View>
  );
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
      out.push(
        <View key={k()} style={s.codeBlock} accessibilityLabel={`${m[2] || "Code"} block`}>
          <Text style={s.codeLang}>{m[2] || "code"}</Text>
          <ScrollView horizontal><Text style={s.codeText} selectable>{body.join("\n")}</Text></ScrollView>
        </View>,
      );
      continue;
    }
    if ((m = RE.heading.exec(line))) {
      const level = m[1]!.length;
      out.push(<Text key={k()} style={[s.heading, level <= 1 ? s.h1 : level === 2 ? s.h2 : s.h3]} accessibilityRole="header">{inline(m[2]!, k())}</Text>);
      i++;
      continue;
    }
    if (RE.hr.test(line)) {
      out.push(<View key={k()} style={s.hr} />);
      i++;
      continue;
    }
    if (RE.quote.test(line)) {
      const body: string[] = [];
      while (i < lines.length && RE.quote.test(lines[i]!)) body.push(RE.quote.exec(lines[i++]!)![1]!);
      const key = k();
      out.push(<View key={key} style={s.quote}>{blocks(body.join("\n"), `${key}q`)}</View>);
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && RE.tableSep.test(lines[i + 1]!)) {
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim()) rows.push(cells(lines[i++]!));
      const key = k();
      out.push(
        <ScrollView key={key} horizontal style={s.tableWrap}>
          <View accessibilityLabel="Table">
            <View style={[s.tr, s.th]}>{head.map((c, j) => <Text key={j} style={[s.td, s.bold]}>{inline(c, `${key}h${j}`)}</Text>)}</View>
            {rows.map((r, ri) => (
              <View key={ri} style={s.tr}>{head.map((_, j) => <Text key={j} style={s.td}>{inline(r[j] ?? "", `${key}r${ri}c${j}`)}</Text>)}</View>
            ))}
          </View>
        </ScrollView>,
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
    out.push(<Text key={key} style={s.text} selectable>{para.flatMap((l, n) => (n ? ["\n", ...inline(l, `${key}.${n}`)] : inline(l, `${key}.${n}`)))}</Text>);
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
  const [open, setOpen] = useState(false);
  return (
    <View style={s.root}>
      {reasoning !== null && (
        <View style={s.reasoning}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((o) => !o)}>
            <Text style={s.reasoningHead}>{`${open ? "▾" : "▸"} ${thinking ? "Reasoning…" : "Reasoning"}`}</Text>
          </Pressable>
          {open && <View style={s.root}>{blocks(reasoning, "r")}</View>}
        </View>
      )}
      {blocks(answer)}
    </View>
  );
}

const s = StyleSheet.create({
  root: { gap: 6 },
  flex: { flex: 1 },
  text: { ...font.body, color: color.text },
  bold: { fontWeight: "700" },
  italic: { fontStyle: "italic" },
  strike: { textDecorationLine: "line-through" },
  code: { fontFamily: "Menlo", fontSize: 13, color: "#0d4f8f", backgroundColor: "rgba(214,236,252,0.7)" },
  link: { color: "#0d63b8", textDecorationLine: "underline" },
  href: { color: color.muted, fontSize: 12, textDecorationLine: "none" },
  heading: { color: color.ice, fontWeight: "700", marginTop: 4 },
  h1: { fontSize: 19 },
  h2: { fontSize: 17 },
  h3: { fontSize: 15.5 },
  hr: { height: 1, backgroundColor: color.lineHi, marginVertical: 6 },
  quote: { borderLeftWidth: 3, borderLeftColor: color.lineHi, paddingLeft: 10, gap: 6 },
  list: { gap: 3 },
  item: { flexDirection: "row", gap: 6 },
  bullet: { ...font.body, color: color.cyan, minWidth: 16 },
  nested: { paddingLeft: 18, marginTop: 3 },
  codeBlock: { borderWidth: 1, borderColor: color.line, borderRadius: 6, backgroundColor: "rgba(238,247,254,0.95)", padding: 8, gap: 4 },
  codeLang: { ...font.label, fontSize: 9.5, color: color.muted },
  codeText: { fontFamily: "Menlo", fontSize: 12.5, color: color.text },
  tableWrap: { flexGrow: 0 },
  tr: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: color.line },
  th: { backgroundColor: "rgba(214,236,252,0.6)" },
  td: { ...font.small, color: color.text, paddingVertical: 4, paddingHorizontal: 8, minWidth: 80 },
  reasoning: { borderWidth: 1, borderColor: color.line, borderRadius: 6, padding: 6, gap: 4, backgroundColor: "rgba(246,251,255,0.9)" },
  reasoningHead: { ...font.small, color: color.muted, fontWeight: "600" },
});
