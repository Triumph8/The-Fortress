/* Semantic search on the iPhone itself: the embeddings module (modules/fortress-embeddings: Swift,
   NaturalLanguage) as an EmbeddingProvider for the shared library code. Two kinds:
   - the sentence embedding iOS already has for a language: "on-device:<language>";
   - Apple's contextual embedding (decision D20): "on-device:contextual:<language>". Its files may
     have to come from Apple first; the runtime asks iOS for them only after the owner confirms and
     with the Internet switch on. No library text leaves the phone either way.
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

export interface ContextualLanguage extends EmbeddingLanguage {
  assets: boolean; // its files are on the iPhone
  maxTokens: number;
  model: string;
}

export const CONTEXTUAL = "contextual:";
export const contextualId = (code: string) => `${ON_DEVICE_PREFIX}${CONTEXTUAL}${code}`;
/* The language of a contextual setting id, or null for any other id. */
export const contextualCode = (id: string | null | undefined): string | null =>
  id && id.startsWith(ON_DEVICE_PREFIX + CONTEXTUAL) ? id.slice((ON_DEVICE_PREFIX + CONTEXTUAL).length) : null;

type NativeVectors = { ok: true; dimension: number; revision: number; vectors: number[][] } | { ok: false; message: string };
export type AssetsResult = { ok: true; available: boolean } | { ok: false; message: string };

export interface EmbeddingsNative {
  languages(): Promise<EmbeddingLanguage[]>;
  embed(texts: string[], language: string): Promise<NativeVectors>;
  // Apple's contextual embedding; absent from builds made before D20.
  contextualLanguages?(): Promise<ContextualLanguage[]>;
  requestContextualAssets?(language: string): Promise<AssetsResult>;
  embedContextual?(texts: string[], language: string): Promise<NativeVectors>;
}

export interface OnDeviceEmbeddings {
  languages(): Promise<EmbeddingLanguage[]>;
  contextualLanguages(): Promise<ContextualLanguage[]>;
  /* Asks iOS for a contextual embedding's files (a download from Apple when missing). The runtime checks the Internet switch first. */
  requestAssets(code: string): Promise<AssetsResult>;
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
  const contextualLanguages = async () => (mod.contextualLanguages ? mod.contextualLanguages() : []);
  return {
    languages: () => mod.languages(),
    contextualLanguages,
    async requestAssets(code) {
      if (!mod.requestContextualAssets) return { ok: false, message: "This build of the app has no contextual embedding." };
      return mod.requestContextualAssets(code);
    },
    async access(settingId) {
      const ctx = contextualCode(settingId);
      if (ctx !== null) {
        const lang = (await contextualLanguages()).find((l) => l.code === ctx);
        if (!lang || !mod.embedContextual) return { available: false, reason: `This iPhone has no contextual embedding for ${languageName(ctx)}. Choose another in the Library.` };
        if (!lang.assets) return { available: false, reason: `Apple's ${languageName(ctx)} embedding is not downloaded yet. Download it in the Library (Internet must be on).` };
        return { available: true, provider: over(mod.embedContextual.bind(mod), lang, "apple-nl-contextual") };
      }
      const code = settingId.slice(ON_DEVICE_PREFIX.length);
      const lang = (await mod.languages()).find((l) => l.code === code);
      if (!lang) return { available: false, reason: `This iPhone has no built-in ${languageName(code)} sentence embedding. Choose another in the Library.` };
      return { available: true, provider: over(mod.embed.bind(mod), lang, "apple-nl-sentence") };
    },
  };
}

function over(embed: (texts: string[], language: string) => Promise<NativeVectors>, lang: EmbeddingLanguage, kind: string): EmbeddingProvider {
  return {
    // The vector space: a new iOS revision gets its own index rather than mixing with the old one.
    key: `${kind}:${lang.code}:r${lang.revision}:d${lang.dimension}`,
    async embed(texts) {
      const out: Float32Array[] = [];
      for (let i = 0; i < texts.length; i += BATCH) {
        const r = await embed(texts.slice(i, i + BATCH), lang.code);
        if (!r.ok) throw new Error(r.message);
        if (r.revision !== lang.revision || r.dimension !== lang.dimension) throw new Error("The system's embedding changed while indexing. Build the semantic index again.");
        out.push(...r.vectors.map((v) => Float32Array.from(v)));
      }
      return out;
    },
  };
}
