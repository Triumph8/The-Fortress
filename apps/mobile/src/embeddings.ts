/* Semantic search on the iPhone itself: the embeddings module (modules/fortress-embeddings: Swift,
   NaturalLanguage) as an EmbeddingProvider for the shared library code. Only the sentence
   embeddings iOS already has are offered; nothing is downloaded and no text leaves the phone.
   The library's semantic setting (embedding_provider_id) names it as "on-device:<language>".
   Returns null when the module is not in this build (tests, Expo Go). */

import type { EmbeddingAccess, EmbeddingProvider } from "@fortress/core";
import { requireOptionalNativeModule } from "expo";

export const ON_DEVICE_PREFIX = "on-device:";
export const isOnDevice = (id: string | null | undefined): id is string => !!id && id.startsWith(ON_DEVICE_PREFIX);

export interface EmbeddingLanguage {
  code: string;
  dimension: number;
  revision: number;
}

export interface EmbeddingsNative {
  languages(): Promise<EmbeddingLanguage[]>;
  embed(texts: string[], language: string): Promise<{ ok: true; dimension: number; revision: number; vectors: number[][] } | { ok: false; message: string }>;
}

export interface OnDeviceEmbeddings {
  languages(): Promise<EmbeddingLanguage[]>;
  access(settingId: string): Promise<EmbeddingAccess>;
}

/* Names for the languages the module may offer; any other shows its code. */
const NAMES: Record<string, string> = {
  en: "English", fr: "French", de: "German", es: "Spanish", it: "Italian", pt: "Portuguese", nl: "Dutch", sv: "Swedish", da: "Danish",
  nb: "Norwegian", fi: "Finnish", pl: "Polish", cs: "Czech", ru: "Russian", uk: "Ukrainian", tr: "Turkish", el: "Greek", he: "Hebrew",
  ar: "Arabic", hi: "Hindi", ja: "Japanese", ko: "Korean", "zh-Hans": "Chinese (Simplified)", "zh-Hant": "Chinese (Traditional)",
  vi: "Vietnamese", th: "Thai", id: "Indonesian",
};
export const languageName = (code: string) => NAMES[code] ?? code;

export const EMBEDDINGS_MODULE_NAME = "FortressEmbeddings";
const BATCH = 32;

export function nativeEmbeddings(
  load: () => EmbeddingsNative | null = () => requireOptionalNativeModule<EmbeddingsNative>(EMBEDDINGS_MODULE_NAME),
): OnDeviceEmbeddings | null {
  const mod = load();
  return mod ? embeddingsOver(mod) : null;
}

/* Exported for tests, which pass a scripted module. */
export function embeddingsOver(mod: EmbeddingsNative): OnDeviceEmbeddings {
  return {
    languages: () => mod.languages(),
    async access(settingId) {
      const code = settingId.slice(ON_DEVICE_PREFIX.length);
      const lang = (await mod.languages()).find((l) => l.code === code);
      if (!lang) return { available: false, reason: `This iPhone has no built-in ${languageName(code)} sentence embedding. Choose another in the Library.` };
      const provider: EmbeddingProvider = {
        // The vector space: a new iOS revision gets its own index rather than mixing with the old one.
        key: `apple-nl-sentence:${lang.code}:r${lang.revision}:d${lang.dimension}`,
        async embed(texts) {
          const out: Float32Array[] = [];
          for (let i = 0; i < texts.length; i += BATCH) {
            const r = await mod.embed(texts.slice(i, i + BATCH), lang.code);
            if (!r.ok) throw new Error(r.message);
            if (r.revision !== lang.revision || r.dimension !== lang.dimension) throw new Error("The system's embedding changed while indexing. Build the semantic index again.");
            out.push(...r.vectors.map((v) => Float32Array.from(v)));
          }
          return out;
        },
      };
      return { available: true, provider };
    },
  };
}
