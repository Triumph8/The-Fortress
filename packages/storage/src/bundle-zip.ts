/* .fortress files are zip archives of the bundle files (contracts/bundle-spec.md). */

import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

export function zipBundle(files: Record<string, string | Uint8Array>): Uint8Array {
  return zipSync(
    Object.fromEntries(Object.entries(files).map(([name, v]) => [name, typeof v === "string" ? strToU8(v) : v])),
    { level: 6 },
  );
}

export class BundleReadError extends Error {}

const LIBRARY = "To add documents, PDFs, Word files or photos to the library, use Library → Import documents.";
const starts = (b: Uint8Array, ...sig: number[]) => sig.every((x, i) => b[i] === x);

/* Why the bytes are not a .fortress file, in words the person can act on. */
export function notABundle(bytes: Uint8Array): string {
  const head = "This is not a Fortress export (.fortress) file";
  if (bytes.length === 0) return `${head}: it is empty (0 bytes), so it was probably not saved completely. Export again and save it with Save to Files.`;
  if (starts(bytes, 0x25, 0x50, 0x44, 0x46)) return `${head}: it is a PDF. ${LIBRARY}`;
  if (starts(bytes, 0xff, 0xd8, 0xff) || starts(bytes, 0x89, 0x50, 0x4e, 0x47) || (bytes.length > 12 && String.fromCharCode(...bytes.slice(4, 8)) === "ftyp")) {
    return `${head}: it is an image. ${LIBRARY}`;
  }
  return OTHER;
}
const OTHER = `This is not a Fortress export (.fortress) file. Only files made with Settings → Your data → Export can be imported here. ${LIBRARY}`;

const MAX_TOTAL_BYTES = 1024 * 1024 * 1024; // refuse archives that would expand beyond 1 GB
const ORIGINAL = /^originals\/[0-9a-f-]{36}$/;

/* Data files come back as text, original documents as bytes. Anything else in the archive is ignored. */
export function unzipBundle(bytes: Uint8Array): Record<string, string | Uint8Array> {
  let total = 0;
  let word = false;
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes, {
      filter: (f) => {
        total += f.originalSize;
        if (f.name.startsWith("word/")) word = true;
        if (total > MAX_TOTAL_BYTES) throw new BundleReadError("The file is too large to import.");
        return f.name === "manifest.json" || /^data\/[a-z_]+\.jsonl$/.test(f.name) || ORIGINAL.test(f.name);
      },
    });
  } catch (e) {
    if (e instanceof BundleReadError) throw e;
    throw new BundleReadError(notABundle(bytes));
  }
  // A zip archive, but not one of ours (a Word file is a zip archive too).
  if (!entries["manifest.json"]) {
    throw new BundleReadError(word ? `This is not a Fortress export (.fortress) file: it is a Word document. ${LIBRARY}` : OTHER);
  }
  return Object.fromEntries(Object.entries(entries).map(([name, data]) => [name, ORIGINAL.test(name) ? data : strFromU8(data)]));
}
