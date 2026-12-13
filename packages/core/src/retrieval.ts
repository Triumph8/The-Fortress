/* Retrieval building blocks (contracts/knowledge-spec.md §4). Pure functions. */

const STOP_WORDS = new Set(
  ("a an and are as at be but by can could did do does down for from he her his how i if in into is it its me my no not of on " +
    "or our out she should so than that the their them then there they this to up was we what when where which who why will " +
    "with would you your about").split(" "),
);

const WORD = /[\p{L}\p{N}]+/gu;
const words = (text: string) => text.toLowerCase().match(WORD) ?? [];

/* A safe FTS5 query: OR of quoted terms. Returns null when there is nothing to search for. */
export function ftsQuery(text: string): string | null {
  const phrases: string[] = [];
  const rest = text.replace(/"([^"]*)"/g, (_m, inner: string) => {
    const w = words(inner);
    if (w.length) phrases.push(w.join(" "));
    return " ";
  });
  let ws = words(rest).filter((w) => !(w.length === 1 && /\p{L}/u.test(w)));
  if (ws.some((w) => !STOP_WORDS.has(w))) ws = ws.filter((w) => !STOP_WORDS.has(w));
  const terms = [...new Set([...phrases, ...ws])].slice(0, 16);
  return terms.length ? terms.map((t) => `"${t}"`).join(" OR ") : null;
}

export interface Fused {
  id: string;
  score: number;
  bestRank: number;
  ranks: (number | null)[]; // rank in each input list (from 1), or null
}

/* Reciprocal-rank fusion with k = 60. */
export function reciprocalRankFusion(lists: string[][], k = 60): Fused[] {
  const by = new Map<string, Fused>();
  lists.forEach((list, li) => {
    list.forEach((id, i) => {
      const rank = i + 1;
      const f = by.get(id) ?? { id, score: 0, bestRank: Infinity, ranks: lists.map(() => null) };
      f.score += 1 / (k + rank);
      f.bestRank = Math.min(f.bestRank, rank);
      f.ranks[li] = rank;
      by.set(id, f);
    });
  });
  return [...by.values()].sort((a, b) => b.score - a.score || a.bestRank - b.bestRank || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/* float32 little-endian, as stored in chunk_embeddings.vector */
export function encodeVector(v: Float32Array): Uint8Array {
  const out = new Uint8Array(v.length * 4);
  const view = new DataView(out.buffer);
  v.forEach((x, i) => view.setFloat32(i * 4, x, true));
  return out;
}

export function decodeVector(bytes: Uint8Array): Float32Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(Math.floor(bytes.byteLength / 4));
  for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true);
  return out;
}

export function citationLabel(src: { title: string; author: string; page_start: number | null; page_end: number | null; heading: string }): string {
  let s = src.title;
  if (src.author.trim()) s += " — " + src.author.trim();
  const a = src.page_start ?? src.page_end;
  const b = src.page_end ?? src.page_start;
  if (a !== null && b !== null) s += a === b ? `, p. ${a}` : `, pp. ${a}–${b}`;
  else if (src.heading.trim()) s += ", § " + src.heading.trim();
  return s;
}
