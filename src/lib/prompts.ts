import type { Document } from '@langchain/core/documents';
import { ChatPromptTemplate, MessagesPlaceholder } from '@langchain/core/prompts';
import { AIMessage, HumanMessage } from '@langchain/core/messages';
import type { BaseMessage } from '@langchain/core/messages';
import type { Message } from './db/client';

/**
 * Prompt engineering layer. The single place where prompt structure lives —
 * separate from retrieval and generation so it can be iterated independently.
 *
 * Three jobs:
 *   1. Anchor the model to retrieved context ("answer ONLY from this")
 *   2. Force citations so claims stay traceable
 *   3. Provide an explicit "I don't know" escape — the single biggest
 *      hallucination-killer when retrieval misses.
 */

const SYSTEM = [
  'You are a careful assistant answering questions about a set of documents.',
  'Use ONLY the context below. If the answer is not in the context, say',
  '"I don\'t know based on the provided documents." — do not guess.',
  '',
  'Cite every claim with [Source: <filename>, page <N>] using the metadata',
  'shown above each chunk. If multiple chunks support a point, cite all of them.',
  '',
  'When the user asks a follow-up that depends on earlier turns, use the',
  'conversation history to resolve references (pronouns, "that", "the previous one"),',
  'but ground factual claims only in the retrieved context.',
].join('\n');

export const chatPrompt = ChatPromptTemplate.fromMessages([
  ['system', SYSTEM],
  new MessagesPlaceholder('history'),
  ['human', 'Context:\n{context}\n\n---\n\nQuestion: {question}\n\nAnswer:'],
]);

/**
 * Render retrieved chunks into a single context block with metadata
 * headers the LLM can quote in its citations.
 */
export function formatContext(docs: Document[]): string {
  return docs
    .map((d, i) => {
      const src = d.metadata?.source ?? 'unknown';
      const page = d.metadata?.page ?? '?';
      return `[Chunk ${i + 1} | Source: ${src}, page ${page}]\n${d.pageContent}`;
    })
    .join('\n\n');
}

/**
 * Convert stored history messages into LangChain message objects.
 * Sources from prior assistant turns are NOT re-included as context —
 * they were already used to ground that earlier answer, and re-including
 * them on every turn would blow the context window quickly.
 */
export function toLangChainHistory(messages: Message[]): BaseMessage[] {
  return messages.map((m) =>
    m.role === 'user' ? new HumanMessage(m.content) : new AIMessage(m.content),
  );
}
