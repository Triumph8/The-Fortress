/* Splitting extracted text into passages for indexing (contracts/knowledge-spec.md §3). */

export interface TextBlock {
  text: string;
  page: number | null;
  heading: string;
}

export interface ChunkDraft {
  ordinal: number;
  text: string;
  heading: string;
  page_start: number | null;
  page_end: number | null;
}

interface Unit {
  text: string;
  page: number | null;
  heading: string;
  sep: string;
}

function hardSplit(sentence: string, max: number): { text: string; sep: string }[] {
  const out: { text: string; sep: string }[] = [];
  let rest = sentence;
  let sep = "";
  while (rest.length > max) {
    const at = rest.lastIndexOf(" ", max);
    if (at > 0) {
      out.push({ text: rest.slice(0, at), sep });
      rest = rest.slice(at + 1);
      sep = " ";
    } else {
      out.push({ text: rest.slice(0, max), sep });
      rest = rest.slice(max);
      sep = "";
    }
  }
  if (rest) out.push({ text: rest, sep });
  return out;
}

function units(blocks: TextBlock[], max: number): Unit[] {
  const out: Unit[] = [];
  for (const b of blocks) {
    for (const raw of b.text.split(/\n\s*\n/)) {
      const text = raw.replace(/\s+/g, " ").trim();
      if (!text) continue;
      const base = { page: b.page, heading: b.heading };
      if (text.length <= max) {
        out.push({ ...base, text, sep: "\n\n" });
        continue;
      }
      let first = true;
      for (const sentence of text.split(/(?<=[.!?])\s+/)) {
        hardSplit(sentence, max).forEach((piece, i) => {
          // paragraph start: blank line; sentence start: a space; inside a sentence: what the split removed
          const sep = first ? "\n\n" : i === 0 ? " " : piece.sep;
          out.push({ ...base, text: piece.text, sep });
          first = false;
        });
      }
    }
  }
  return out;
}

const joined = (us: Unit[]) => us.map((u, i) => (i === 0 ? u.text : u.sep + u.text)).join("");

export function chunkBlocks(blocks: TextBlock[], opts: { maxChars?: number; overlapChars?: number } = {}): ChunkDraft[] {
  const max = opts.maxChars ?? 2000;
  const overlap = opts.overlapChars ?? 200;
  const chunks: ChunkDraft[] = [];
  let current: Unit[] = [];

  const close = () => {
    if (!current.length) return;
    const pages = current.map((u) => u.page).filter((p): p is number => p !== null);
    chunks.push({
      ordinal: chunks.length,
      text: joined(current),
      heading: current[0]!.heading,
      page_start: pages.length ? Math.min(...pages) : null,
      page_end: pages.length ? Math.max(...pages) : null,
    });
  };

  for (const u of units(blocks, max)) {
    if (current.length && u.heading !== current[0]!.heading) {
      close();
      current = [];
    }
    if (current.length && joined([...current, u]).length > max) {
      close();
      let tail: Unit[] = [];
      for (let n = 1; n < current.length; n++) {
        const candidate = current.slice(current.length - n);
        if (joined(candidate).length > overlap) break;
        tail = candidate;
      }
      current = tail.length && joined([...tail, u]).length <= max ? tail : [];
    }
    current.push(u);
  }
  close();
  return chunks;
}
