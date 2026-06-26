import { NextResponse } from 'next/server';
import {
  deleteSession,
  getSession,
  listMessages,
  renameSession,
} from '@/lib/db/client';
import { requireUser } from '@/middleware/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function GET(req: Request, { params }: Ctx) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;

  const { id } = await params;
  const session = getSession(id);
  if (!session) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  return NextResponse.json({ session, messages: listMessages(id) });
}

export async function PATCH(req: Request, { params }: Ctx) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;

  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  if (!title) return NextResponse.json({ error: 'Missing title' }, { status: 400 });
  if (!getSession(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  renameSession(id, title);
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request, { params }: Ctx) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;

  const { id } = await params;
  deleteSession(id);
  return NextResponse.json({ ok: true });
}
