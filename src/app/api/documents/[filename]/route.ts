import { NextResponse } from 'next/server';
import { deletePdf, isValidPdfFilename } from '@/lib/services/ingest-service';
import { requireUser } from '@/middleware/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Ctx {
  params: Promise<{ filename: string }>;
}

export async function DELETE(req: Request, { params }: Ctx) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;

  const { filename } = await params;
  const decoded = decodeURIComponent(filename);

  if (!isValidPdfFilename(decoded)) {
    return NextResponse.json({ error: 'Invalid filename' }, { status: 400 });
  }

  try {
    deletePdf(decoded);
    // The index is now stale — the client should trigger a reindex.
    return NextResponse.json({ ok: true, indexStale: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Delete failed' },
      { status: 500 },
    );
  }
}
