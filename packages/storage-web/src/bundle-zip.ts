/* .fortress files are zip archives of the bundle files (contracts/bundle-spec.md). */

import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

export function zipBundle(files: Record<string, string | Uint8Array>): Uint8Array {
  return zipSync(
    Object.fromEntries(Object.entries(files).map(([name, v]) => [name, typeof v === "string" ? strToU8(v) : v])),
    { level: 6 },
  );
}

export class BundleReadError extends Error {}

const MAX_TOTAL_BYTES = 1024 * 1024 * 1024; // refuse archives that would expand beyond 1 GB
const ORIGINAL = /^originals\/[0-9a-f-]{36}$/;

/* Data files come back as text, original documents as bytes. Anything else in the archive is ignored. */
export function unzipBundle(bytes: Uint8Array): Record<string, string | Uint8Array> {
  let total = 0;
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes, {
      filter: (f) => {
        total += f.originalSize;
        if (total > MAX_TOTAL_BYTES) throw new BundleReadError("The file is too large to import.");
        return f.name === "manifest.json" || /^data\/[a-z_]+\.jsonl$/.test(f.name) || ORIGINAL.test(f.name);
      },
    });
  } catch (e) {
    if (e instanceof BundleReadError) throw e;
    throw new BundleReadError("This is not a Fortress export (.fortress) file.");
  }
  return Object.fromEntries(Object.entries(entries).map(([name, data]) => [name, ORIGINAL.test(name) ? data : strFromU8(data)]));
}
