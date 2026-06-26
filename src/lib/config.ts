import path from 'node:path';

/**
 * Shared config. One file to tune chunking, retrieval, embeddings, paths.
 * Both the ingest script and the chat service read from here.
 */

// Paths
export const PDF_DIR = path.resolve(process.cwd(), 'data/pdfs');
export const INDEX_DIR = path.resolve(process.cwd(), 'data/index');
export const DB_PATH = path.resolve(process.cwd(), 'data/chat.db');

// Chunking
export const CHUNK_SIZE = 1000;
export const CHUNK_OVERLAP = 150;

// Embeddings — runs locally via ONNX, no API key needed
export const EMBED_MODEL = 'Xenova/all-MiniLM-L6-v2';
export const EMBED_DIM = 384;

// Retrieval
export const DEFAULT_K = 4;

// Chat
export const MAX_HISTORY_MESSAGES = 10; // turns of history included in context
