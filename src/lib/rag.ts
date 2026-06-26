import type { Document } from '@langchain/core/documents';
import { DEFAULT_K } from './config';
import { loadIndex } from './vectorstore';

/**
 * RAG pipeline — retrieval only. Generation is owned by the chat service.
 *
 * Keeping retrieval as a pure function (question → docs) makes it trivial
 * to swap the underlying store, add a reranker, or change the search
 * strategy without touching the chat orchestration.
 */

export interface RetrieveOptions {
  k?: number;
  useMmr?: boolean;
}

export async function retrieve(
  question: string,
  opts: RetrieveOptions = {},
): Promise<Document[]> {
  const { k = DEFAULT_K, useMmr = false } = opts;

  const store = await loadIndex();

  // MMR trades a little relevance for diversity. Useful when top-k chunks
  // are near-duplicates — common with docs full of repeated boilerplate.
  // Plain similarity is the default: faster, good enough for most queries.
  if (useMmr) {
    return store.maxMarginalRelevanceSearch(question, {
      k,
      fetchK: Math.max(k * 4, 20),
    });
  }
  return store.similaritySearch(question, k);
}
