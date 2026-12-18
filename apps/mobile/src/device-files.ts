/* Files in and out of the app on the iPhone: the system file picker (Files, iCloud Drive if the
   owner uses it, other apps' storage) and the share sheet (save to Files, AirDrop, …). Both are
   the user's own actions in iOS's own interface; the app reaches no server. Tests use a scripted
   stand-in with the same interface. */

import type { IncomingFile } from "@fortress/core";
import { File, Paths } from "expo-file-system";
import { isAvailableAsync, shareAsync } from "expo-sharing";

export interface DeviceFiles {
  /* Lets the user choose files. Returns null when they cancel. */
  pick(opts: { multiple: boolean; types?: string[] }): Promise<IncomingFile[] | null>;
  /* Offers bytes through the share sheet under a file name. */
  share(bytes: Uint8Array, name: string, mediaType: string): Promise<void>;
}

/* Uniform Type Identifiers for the share sheet, so iOS offers the right apps. */
const UTI: Record<string, string> = {
  "application/json": "public.json",
  "application/zip": "public.zip-archive",
  "application/pdf": "com.adobe.pdf",
  "text/plain": "public.plain-text",
  "text/markdown": "net.daringfireball.markdown",
  "image/png": "public.png",
};

export const nativeFiles: DeviceFiles = {
  async pick({ multiple, types }) {
    const picked = multiple
      ? await File.pickFileAsync({ multipleFiles: true, ...(types ? { mimeTypes: types } : {}) })
      : await File.pickFileAsync({ ...(types ? { mimeTypes: types } : {}) });
    if (picked.canceled) return null;
    const files = Array.isArray(picked.result) ? picked.result : [picked.result];
    return Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.bytes()), mediaType: f.type ?? "" })));
  },

  async share(bytes, name, mediaType) {
    if (!(await isAvailableAsync())) throw new Error("Sharing is not available on this device.");
    const file = new File(Paths.cache, name);
    if (file.exists) file.delete();
    file.create();
    await file.write(bytes);
    try {
      await shareAsync(file.uri, { mimeType: mediaType, ...(UTI[mediaType] ? { UTI: UTI[mediaType] } : {}), dialogTitle: name });
    } finally {
      // The share sheet has copied or sent it by now; don't leave a copy in the cache.
      if (file.exists) file.delete();
    }
  },
};
