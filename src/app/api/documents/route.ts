import { NextResponse } from 'next/server';
import {
  isIndexReady,
  isValidPdfFilename,
  listIndexedPdfs,
  savePdf,
} from '@/lib/services/ingest-service';
import { requireUser } from '@/middleware/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_FILE_SIZE = 25 * 1024 * 1024; // 25 MB — sane demo limit

export async function GET(req: Request) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;

  return NextResponse.json({
    pdfs: listIndexedPdfs(),
    indexReady: isIndexReady(),
  });
}

export async function POST(req: Request) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Expected multipart/form-data' }, { status: 400 });
  }

  const files = formData.getAll('files');
  if (files.length === 0) {
    return NextResponse.json({ error: 'No files uploaded (field name must be "files")' }, { status: 400 });
  }

  const saved: string[] = [];
  const errors: Array<{ filename: string; reason: string }> = [];

  for (const entry of files) {
    if (!(entry instanceof File)) {
      errors.push({ filename: '(non-file field)', reason: 'Not a file' });
      continue;
    }
    if (!isValidPdfFilename(entry.name)) {
      errors.push({ filename: entry.name, reason: 'Invalid filename — must be a .pdf, no path separators' });
      continue;
    }
    if (entry.size === 0) {
      errors.push({ filename: entry.name, reason: 'Empty file' });
      continue;
    }
    if (entry.size > MAX_FILE_SIZE) {
      errors.push({ filename: entry.name, reason: `Exceeds ${MAX_FILE_SIZE / 1024 / 1024}MB limit` });
      continue;
    }

    try {
      const buffer = await entry.arrayBuffer();
      // Quick magic-byte sniff — PDFs start with "%PDF-". Catches files
      // that have a .pdf extension but aren't actually PDFs.
      const head = new Uint8Array(buffer.slice(0, 5));
      const magic = String.fromCharCode(...head);
      if (magic !== '%PDF-') {
        errors.push({ filename: entry.name, reason: 'Not a valid PDF (bad magic bytes)' });
        continue;
      }
      await savePdf(entry.name, buffer);
      saved.push(entry.name);
    } catch (err) {
      errors.push({
        filename: entry.name,
        reason: err instanceof Error ? err.message : 'Save failed',
      });
    }
  }

  return NextResponse.json({
    saved,
    errors,
    indexStale: saved.length > 0, // tell the client it should kick off reindex
  });
}
