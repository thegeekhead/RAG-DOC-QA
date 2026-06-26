import fs from 'node:fs';
import path from 'node:path';

import { Document } from '@langchain/core/documents';
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import pdf from 'pdf-parse';

import { CHUNK_OVERLAP, CHUNK_SIZE, INDEX_DIR, PDF_DIR } from '../config';
import { buildIndex } from '../vectorstore';

/**
 * PDF ingestion pipeline. Single source of truth for chunking + embedding +
 * indexing — called from both the CLI script and the /api/documents/reindex
 * route. No logic duplicated between them.
 *
 * Strategy: full rebuild on every reindex. Wipes data/index/ and re-embeds
 * everything. Simple, correct, fine for demo-scale corpora. For a larger
 * corpus the upgrade is incremental indexing via HNSWLib's addDocuments() —
 * track which PDFs are already embedded by hash, skip unchanged ones, add
 * only the new ones. Left as a noted next step.
 */

export interface IngestProgress {
  stage: 'loading' | 'chunking' | 'embedding' | 'done';
  message: string;
  filesLoaded?: number;
  pagesLoaded?: number;
  chunksCreated?: number;
}

export interface IngestResult {
  files: number;
  pages: number;
  chunks: number;
}

export type ProgressCallback = (p: IngestProgress) => void;

export function listIndexedPdfs(): string[] {
  if (!fs.existsSync(PDF_DIR)) return [];
  return fs
    .readdirSync(PDF_DIR)
    .filter((f) => f.toLowerCase().endsWith('.pdf'))
    .sort();
}

export function isIndexReady(): boolean {
  return fs.existsSync(INDEX_DIR);
}

async function loadPdfs(onProgress?: ProgressCallback): Promise<Document[]> {
  if (!fs.existsSync(PDF_DIR)) {
    throw new Error(`PDF directory missing: ${PDF_DIR}`);
  }

  const files = listIndexedPdfs();
  if (files.length === 0) {
    throw new Error(`No PDFs found in ${PDF_DIR}/. Upload some first.`);
  }

  const docs: Document[] = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    onProgress?.({
      stage: 'loading',
      message: `Loading ${file} (${i + 1}/${files.length})`,
      filesLoaded: i,
    });

    const buffer = fs.readFileSync(path.join(PDF_DIR, file));
    const parsed = await pdf(buffer);

    // pdf-parse returns the whole document as one string. Split on the
    // form-feed character (\f) which most PDFs use as a page separator.
    // PDFs without form-feed markers collapse to one logical page and lose
    // per-page citation granularity but still chunk + retrieve correctly.
    const pages = parsed.text.split('\f');

    pages.forEach((pageText, idx) => {
      const trimmed = pageText.trim();
      if (!trimmed) return;
      docs.push(
        new Document({
          pageContent: trimmed,
          metadata: { source: file, page: idx + 1 },
        }),
      );
    });
  }

  return docs;
}

export async function ingest(onProgress?: ProgressCallback): Promise<IngestResult> {
  // Stage 1: load
  const docs = await loadPdfs(onProgress);
  const files = new Set(docs.map((d) => d.metadata.source)).size;

  // Stage 2: chunk
  onProgress?.({
    stage: 'chunking',
    message: `Chunking ${docs.length} pages (size=${CHUNK_SIZE}, overlap=${CHUNK_OVERLAP})`,
    pagesLoaded: docs.length,
  });

  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize: CHUNK_SIZE,
    chunkOverlap: CHUNK_OVERLAP,
    separators: ['\n\n', '\n', '. ', ' ', ''],
  });
  const chunks = await splitter.splitDocuments(docs);

  // Stage 3: embed + persist
  onProgress?.({
    stage: 'embedding',
    message: `Embedding ${chunks.length} chunks`,
    chunksCreated: chunks.length,
  });

  await buildIndex(chunks);

  onProgress?.({
    stage: 'done',
    message: `Indexed ${files} file(s), ${docs.length} page(s), ${chunks.length} chunk(s)`,
    filesLoaded: files,
    pagesLoaded: docs.length,
    chunksCreated: chunks.length,
  });

  return { files, pages: docs.length, chunks: chunks.length };
}

// --- File management --------------------------------------------------------

const SAFE_FILENAME = /^[a-zA-Z0-9._ \-()]+\.pdf$/i;

export function isValidPdfFilename(name: string): boolean {
  // Block path traversal, weird unicode tricks, non-PDF extensions
  if (!SAFE_FILENAME.test(name)) return false;
  if (name.includes('..') || name.includes('/') || name.includes('\\')) return false;
  return true;
}

export async function savePdf(filename: string, buffer: ArrayBuffer | Uint8Array): Promise<string> {
  if (!isValidPdfFilename(filename)) {
    throw new Error(`Invalid filename: ${filename}`);
  }
  fs.mkdirSync(PDF_DIR, { recursive: true });
  const target = path.join(PDF_DIR, filename);
  const data = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  fs.writeFileSync(target, data);
  return filename;
}

export function deletePdf(filename: string): void {
  if (!isValidPdfFilename(filename)) {
    throw new Error(`Invalid filename: ${filename}`);
  }
  const target = path.join(PDF_DIR, filename);
  if (fs.existsSync(target)) fs.unlinkSync(target);
}
