import {
  addMessage,
  listMessages,
  type Message,
  type SourceRef,
} from '../db/client';
import { MAX_HISTORY_MESSAGES } from '../config';
import { getLLM } from '../llm';
import { retrieve } from '../rag';
import { chatPrompt, formatContext, toLangChainHistory } from '../prompts';

/**
 * Chat orchestrator. The middle box in the architecture diagram.
 *
 * Responsibilities:
 *   - session management (load history)
 *   - context assembly (retrieve + format)
 *   - prompt building (delegated to prompts.ts)
 *   - LLM call (streaming or blocking)
 *   - persistence (write user + assistant messages back)
 *
 * Two entry points:
 *   - chat()       — non-streaming, returns the final answer in one shot
 *   - chatStream() — async iterator of events for SSE / WebSocket streaming
 */

export interface ChatOptions {
  k?: number;
  useMmr?: boolean;
  provider?: 'anthropic' | 'openai';
}

export interface ChatResult {
  answer: string;
  sources: SourceRef[];
  userMessage: Message;
  assistantMessage: Message;
}

function docsToSources(docs: Awaited<ReturnType<typeof retrieve>>): SourceRef[] {
  return docs.map((d) => ({
    source: String(d.metadata?.source ?? 'unknown'),
    page: (d.metadata?.page as string | number | undefined) ?? '?',
    content: d.pageContent,
  }));
}

async function buildContext(sessionId: string, question: string, opts: ChatOptions) {
  // Load recent history; cap to MAX_HISTORY_MESSAGES so the prompt stays
  // bounded as conversations grow. A proper implementation would summarize
  // older turns instead of dropping them.
  const allHistory = listMessages(sessionId);
  const history = allHistory.slice(-MAX_HISTORY_MESSAGES);

  const docs = await retrieve(question, { k: opts.k, useMmr: opts.useMmr });
  const sources = docsToSources(docs);
  const context = formatContext(docs);

  return { history, sources, context };
}

/**
 * Non-streaming chat. Used by /api/ask (for the CLI) and as a fallback.
 */
export async function chat(
  sessionId: string,
  question: string,
  opts: ChatOptions = {},
): Promise<ChatResult> {
  // Persist the user message first so it shows up in history even if
  // generation fails partway through.
  const userMessage = addMessage(sessionId, 'user', question);

  const { history, sources, context } = await buildContext(sessionId, question, opts);

  const llm = await getLLM(opts.provider);
  const chain = chatPrompt.pipe(llm);

  const response = await chain.invoke({
    history: toLangChainHistory(history.slice(0, -1)), // drop the user msg we just added
    context,
    question,
  });

  const answer =
    typeof response.content === 'string' ? response.content : JSON.stringify(response.content);

  const assistantMessage = addMessage(sessionId, 'assistant', answer, sources);

  return { answer, sources, userMessage, assistantMessage };
}

// --- Streaming --------------------------------------------------------------

export type StreamEvent =
  | { type: 'sources'; sources: SourceRef[] }
  | { type: 'token'; text: string }
  | { type: 'done'; userMessageId: string; assistantMessageId: string }
  | { type: 'error'; error: string };

/**
 * Streaming chat. Yields a sequence of events:
 *   1. one `sources` event with the retrieved chunks
 *   2. many `token` events as the LLM generates
 *   3. one `done` event with the persisted message IDs
 *
 * The API route turns these into SSE frames. The shape is intentionally
 * transport-agnostic so the same generator could feed a WebSocket if you
 * needed bidirectional comms.
 */
export async function* chatStream(
  sessionId: string,
  question: string,
  opts: ChatOptions = {},
): AsyncGenerator<StreamEvent> {
  try {
    const userMessage = addMessage(sessionId, 'user', question);

    const { history, sources, context } = await buildContext(sessionId, question, opts);

    // Emit sources up-front so the UI can render the source panel while
    // tokens are still streaming in.
    yield { type: 'sources', sources };

    const llm = await getLLM(opts.provider);
    const chain = chatPrompt.pipe(llm);

    const stream = await chain.stream({
      history: toLangChainHistory(history.slice(0, -1)),
      context,
      question,
    });

    let fullAnswer = '';
    for await (const chunk of stream) {
      const text =
        typeof chunk.content === 'string' ? chunk.content : JSON.stringify(chunk.content);
      if (!text) continue;
      fullAnswer += text;
      yield { type: 'token', text };
    }

    const assistantMessage = addMessage(sessionId, 'assistant', fullAnswer, sources);

    yield {
      type: 'done',
      userMessageId: userMessage.id,
      assistantMessageId: assistantMessage.id,
    };
  } catch (err) {
    yield { type: 'error', error: err instanceof Error ? err.message : 'Unknown error' };
  }
}
