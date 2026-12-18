/* Retrieval building blocks (contracts/knowledge-spec.md §4). Pure functions. */

const STOP_WORDS = new Set(
  ("a an and are as at be but by can could did do does down for from he her his how i if in into is it its me my no not of on " +
    "or our out she should so than that the their them then there they this to up was we what when where which who why will " +
    "with would you your about").split(" "),
);

export const isStopWord = (word: string) => STOP_WORDS.has(word);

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

/* Passage references such as "John 3:16" or "1 Corinthians 13:4" (contracts/knowledge-spec.md §4):
   an optional book number 1-3, a word, a chapter and a verse. Keyword search splits them into
   words that are everywhere ("3", "16"), so search looks them up exactly, first. */
export interface PassageReference { number: string | null; word: string; chapter: string; verse: string }

const REFERENCE = /(?:(?<![\p{L}\p{N}])([1-3])\s+)?(?<![\p{L}\p{N}])(\p{L}+)\s+(\d{1,3})\s*:\s*(\d{1,3})(?!\p{N})/gu;

export function passageReferences(text: string): PassageReference[] {
  const out: PassageReference[] = [];
  for (const m of text.matchAll(REFERENCE)) {
    const word = m[2]!.toLowerCase();
    if (STOP_WORDS.has(word)) continue; // "at 3:15" is a time, not a reference
    const ref = { number: m[1] ?? null, word, chapter: String(Number(m[3])), verse: String(Number(m[4])) };
    if (!out.some((r) => r.number === ref.number && r.word === ref.word && r.chapter === ref.chapter && r.verse === ref.verse)) out.push(ref);
    if (out.length === 4) break;
  }
  return out;
}

/* The FTS5 query that finds candidate passages: one phrase per reference, joined by OR. */
export function referenceQuery(refs: PassageReference[]): string | null {
  return refs.length ? refs.map((r) => `"${[r.number, r.word, r.chapter, r.verse].filter(Boolean).join(" ")}"`).join(" OR ") : null;
}

/* Whether a passage's text contains the reference itself. Without a book number, "1 John 3:16"
   does not count as "John 3:16". Case and spacing around ":" do not matter. */
export function containsReference(ref: PassageReference, text: string): boolean {
  const tail = `\\s+0*${ref.chapter}\\s*:\\s*0*${ref.verse}(?!\\p{N})`;
  const book = ref.word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = ref.number
    ? new RegExp(`(?<![\\p{L}\\p{N}])${ref.number}\\s+${book}${tail}`, "iu")
    : new RegExp(`(?<![\\p{L}\\p{N}])(?<!\\p{N}\\s+)${book}${tail}`, "iu");
  return re.test(text);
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
