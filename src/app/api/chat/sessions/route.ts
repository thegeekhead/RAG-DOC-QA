import { NextResponse } from 'next/server';
import { createSession, listSessions } from '@/lib/db/client';
import { requireUser } from '@/middleware/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;

  return NextResponse.json({ sessions: listSessions() });
}

export async function POST(req: Request) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;

  const body = await req.json().catch(() => ({}));
  const title = typeof body?.title === 'string' && body.title.trim() ? body.title.trim() : 'New chat';
  const session = createSession(title);
  return NextResponse.json({ session });
}
