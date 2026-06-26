import { NextResponse } from 'next/server';
import { ingest, type IngestProgress } from '@/lib/services/ingest-service';
import { requireUser } from '@/middleware/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300; // 5 min — embedding a few PDFs on CPU isn't instant

/**
 * Rebuilds the vector index from whatever PDFs are currently in data/pdfs/.
 *
 * Streams progress as SSE so the UI can show stage-by-stage status:
 *   data: {"stage":"loading", "message":"...", ...}
 *   data: {"stage":"chunking", ...}
 *   data: {"stage":"embedding", ...}
 *   data: {"stage":"done", ...}    OR    data: {"stage":"error", ...}
 *
 * Re-uses the SSE pattern from /api/chat — same wire format, same client-side
 * parsing. Consistency makes the frontend code smaller.
 */

interface ErrorEvent {
  stage: 'error';
  message: string;
}
type Event = IngestProgress | ErrorEvent;

function sseFrame(event: Event): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

export async function POST(req: Request) {
  const user = await requireUser(req);
  if (user instanceof NextResponse) return user;

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const enqueue = (event: Event) => {
        controller.enqueue(encoder.encode(sseFrame(event)));
      };

      try {
        await ingest((progress) => enqueue(progress));
      } catch (err) {
        enqueue({
          stage: 'error',
          message: err instanceof Error ? err.message : 'Unknown error',
        });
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
      'X-Accel-Buffering': 'no',
    },
  });
}
