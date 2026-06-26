import fs from 'node:fs';
import { HNSWLib } from '@langchain/community/vectorstores/hnswlib';
import type { Document } from '@langchain/core/documents';

import { INDEX_DIR } from './config';
import { embeddings } from './embeddings';

/**
 * HNSWLib chosen over Chroma to keep this fully in-process — no Docker,
 * no separate server. HNSW is the algorithm Chroma/Pinecone/Qdrant use
 * under the hood anyway. For a single-user demo this is strictly simpler;
 * for production with concurrent writes I'd switch to a real vector DB.
 */

export async function buildIndex(docs: Document[]): Promise<HNSWLib> {
  if (fs.existsSync(INDEX_DIR)) {
    fs.rmSync(INDEX_DIR, { recursive: true, force: true });
  }
  fs.mkdirSync(INDEX_DIR, { recursive: true });

  const store = await HNSWLib.fromDocuments(docs, embeddings);
  await store.save(INDEX_DIR);
  return store;
}

let cachedStore: HNSWLib | null = null;

export async function loadIndex(): Promise<HNSWLib> {
  if (cachedStore) return cachedStore;
  if (!fs.existsSync(INDEX_DIR)) {
    throw new Error(
      `No index found at ${INDEX_DIR}. Run \`npm run ingest\` first.`,
    );
  }
  cachedStore = await HNSWLib.load(INDEX_DIR, embeddings);
  return cachedStore;
}
