import { NextResponse } from 'next/server';
import { chat } from '@/lib/services/chat-service';
import { createSession } from '@/lib/db/client';
import { requireUser } from '@/middleware/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Non-streaming single-shot Q&A. Kept for the CLI and as a fallback if
 * a client can't consume SSE. Creates an ephemeral session if none is given.
 */
export async function POST(req: Request) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;

  try {
    const body = await req.json();
    const { question, sessionId, k, useMmr, provider } = body as {
      question?: string;
      sessionId?: string;
      k?: number;
      useMmr?: boolean;
      provider?: 'anthropic' | 'openai';
    };

    if (!question || typeof question !== 'string' || !question.trim()) {
      return NextResponse.json({ error: 'Missing or empty question' }, { status: 400 });
    }

    const sid = sessionId ?? createSession('Ad-hoc question').id;
    const result = await chat(sid, question.trim(), { k, useMmr, provider });

    return NextResponse.json({
      sessionId: sid,
      question,
      answer: result.answer,
      sources: result.sources,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
