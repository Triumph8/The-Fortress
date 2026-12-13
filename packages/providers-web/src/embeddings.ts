/* Text embeddings from an OpenAI-compatible server (LM Studio, llama.cpp, Ollama /v1),
   used for the library's optional semantic index. Through the Egress gateway like
   everything else; it never touches the network itself. */

import { classifyEndpoint, type Egress, type EmbeddingAccess, type EmbeddingProvider, type ProviderConfig } from "@fortress/core";

export class OpenAICompatibleEmbeddings implements EmbeddingProvider {
  readonly key: string;
  private readonly base: string;

  constructor(config: ProviderConfig, private readonly model: string, private readonly egress: Egress) {
    this.base = config.endpoint.replace(/\/+$/, "");
    this.key = `${config.id}/${model}`; // vectors from different models never mix
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    const r = await this.egress.json({
      url: `${this.base}/embeddings`, method: "POST", purpose: "knowledge:embed", timeoutMs: 120_000,
      body: { model: this.model, input: texts },
    });
    if (!r.ok) throw new Error(r.message);
    const data = (r.data as { data?: unknown }).data;
    if (!Array.isArray(data) || data.length !== texts.length) throw new Error("The server's embeddings response was not understood.");
    const rows = data as { index?: number; embedding?: unknown }[];
    const ordered = rows.every((d) => typeof d.index === "number") ? [...rows].sort((a, b) => a.index! - b.index!) : rows;
    return ordered.map((d) => {
      if (!Array.isArray(d.embedding) || !d.embedding.length || !d.embedding.every((x) => typeof x === "number")) {
        throw new Error("The server returned an embedding that is not a list of numbers.");
      }
      return Float32Array.from(d.embedding as number[]);
    });
  }
}

/* The embedding provider a configured server offers, or why there is none. Library text is only
   sent to servers on this device or the local network, never to the internet. */
export function embeddingAccess(config: ProviderConfig | null, egress: Egress): EmbeddingAccess {
  if (!config) return { available: false, reason: "No embedding model is configured." };
  if (config.kind !== "openai-compatible") return { available: false, reason: `${config.display_name} cannot produce embeddings.` };
  const model = typeof config.options.embedding_model === "string" ? config.options.embedding_model.trim() : "";
  if (!model) return { available: false, reason: `No embedding model is set for ${config.display_name}.` };
  if (!config.enabled) return { available: false, reason: `${config.display_name} is switched off (Settings → Providers).` };
  if (classifyEndpoint(config.endpoint) === "internet") {
    return { available: false, reason: "Semantic indexing only uses servers on this device or your local network, so library text never leaves your network." };
  }
  return { available: true, provider: new OpenAICompatibleEmbeddings(config, model, egress) };
}
