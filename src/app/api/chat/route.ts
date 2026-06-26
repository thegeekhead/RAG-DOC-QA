import { NextResponse } from 'next/server';
import { chatStream, type StreamEvent } from '@/lib/services/chat-service';
import { getSession } from '@/lib/db/client';
import { requireUser } from '@/middleware/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Streaming chat endpoint.
 *
 * Wire protocol: Server-Sent Events. SSE is the industry-standard for LLM
 * streaming (OpenAI, Anthropic, ChatGPT, Claude.ai all use it) because
 * the channel only needs to flow server → client. WebSocket would work but
 * requires a custom Node server outside Next's runtime; SSE rides on a
 * normal HTTP response and works out of the box.
 *
 * If you ever need bidirectional comms (e.g. user cancellation mid-stream
 * other than via HTTP request abort), the chatStream() generator is already
 * transport-agnostic — swap this route for a WebSocket handler and feed
 * the same events into it.
 *
 * Event shape (one JSON object per SSE message):
 *   { type: 'sources', sources: [...] }
 *   { type: 'token',   text: '...' }     (many)
 *   { type: 'done',    userMessageId, assistantMessageId }
 *   { type: 'error',   error: '...' }
 */

function sseFrame(event: StreamEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

export async function POST(req: Request) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;

  const body = await req.json().catch(() => null);
  if (!body || typeof body.question !== 'string' || !body.question.trim()) {
    return NextResponse.json({ error: 'Missing or empty question' }, { status: 400 });
  }
  if (typeof body.sessionId !== 'string' || !body.sessionId) {
    return NextResponse.json({ error: 'Missing sessionId' }, { status: 400 });
  }
  if (!getSession(body.sessionId)) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  }

  const { sessionId, question, k, useMmr, provider } = body as {
    sessionId: string;
    question: string;
    k?: number;
    useMmr?: boolean;
    provider?: 'anthropic' | 'openai';
  };

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const event of chatStream(sessionId, question.trim(), { k, useMmr, provider })) {
          controller.enqueue(encoder.encode(sseFrame(event)));
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown error';
        controller.enqueue(encoder.encode(sseFrame({ type: 'error', error: message })));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no', // disable proxy buffering (nginx)
    },
  });
}
