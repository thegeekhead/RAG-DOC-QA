import type { BaseChatModel } from '@langchain/core/language_models/chat_models';

/**
 * Pick an LLM based on LLM_PROVIDER. Defaults to Anthropic.
 *
 * Dynamic imports so we don't load both SDKs when only one is configured.
 */
export async function getLLM(provider?: string): Promise<BaseChatModel> {
  const choice = (provider ?? process.env.LLM_PROVIDER ?? 'anthropic').toLowerCase();

  if (choice === 'anthropic') {
    const { ChatAnthropic } = await import('@langchain/anthropic');
    return new ChatAnthropic({
      model: process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-4-5',
      temperature: 0,
      maxTokens: 1024,
    });
  }

  if (choice === 'openai') {
    const { ChatOpenAI } = await import('@langchain/openai');
    return new ChatOpenAI({
      model: process.env.OPENAI_MODEL ?? 'gpt-4o',
      temperature: 0,
    });
  }

  throw new Error(`Unknown LLM_PROVIDER: ${choice}. Use "anthropic" or "openai".`);
}
