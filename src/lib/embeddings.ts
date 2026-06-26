import type { Embeddings } from '@langchain/core/embeddings';
import { EMBED_MODEL } from './config';

/**
 * Local MiniLM embeddings via @xenova/transformers (ONNX runtime).
 *
 * No API key, no network call after first model download. Produces 384-dim
 * vectors that are normalized for cosine similarity.
 *
 * Implements LangChain's Embeddings interface so it plugs into the vector
 * store without adaptation.
 */
class LocalEmbeddings implements Embeddings {
  caller = undefined as never; // satisfy the interface

  private pipelinePromise: Promise<(text: string, opts: object) => Promise<{ data: Float32Array }>> | null = null;

  private async getPipeline() {
    if (!this.pipelinePromise) {
      this.pipelinePromise = (async () => {
        // Dynamic import: the transformers package is ESM and pulls in native
        // ONNX bindings. Lazy-loading keeps cold start fast for code paths
        // that don't actually need embeddings (e.g. the health check).
        const { pipeline } = await import('@xenova/transformers');
        const extractor = await pipeline('feature-extraction', EMBED_MODEL);
        // The pipeline call signature is loose; cast to the shape we use.
        return extractor as unknown as (text: string, opts: object) => Promise<{ data: Float32Array }>;
      })();
    }
    return this.pipelinePromise;
  }

  async embedQuery(text: string): Promise<number[]> {
    const extractor = await this.getPipeline();
    const output = await extractor(text, { pooling: 'mean', normalize: true });
    return Array.from(output.data);
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    // Sequential rather than Promise.all: the underlying ONNX session is
    // single-threaded and parallel calls just queue internally while spiking
    // memory. Sequential is the same wall-clock and gentler on RAM.
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i++) {
      out.push(await this.embedQuery(texts[i]));
      if ((i + 1) % 25 === 0) {
        process.stdout.write(`  embedded ${i + 1}/${texts.length}\r`);
      }
    }
    if (texts.length >= 25) process.stdout.write('\n');
    return out;
  }
}

export const embeddings = new LocalEmbeddings();
