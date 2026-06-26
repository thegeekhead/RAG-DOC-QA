import fs from 'node:fs';
import { NextResponse } from 'next/server';
import { INDEX_DIR, PDF_DIR } from '@/lib/config';

export const runtime = 'nodejs';

export async function GET() {
  const indexExists = fs.existsSync(INDEX_DIR);
  const pdfs = fs.existsSync(PDF_DIR)
    ? fs.readdirSync(PDF_DIR).filter((f) => f.toLowerCase().endsWith('.pdf'))
    : [];
  return NextResponse.json({
    indexReady: indexExists,
    pdfs,
    provider: process.env.LLM_PROVIDER ?? 'anthropic',
  });
}
