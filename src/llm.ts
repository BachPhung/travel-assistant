import 'dotenv/config';
import { ChatAnthropic } from '@langchain/anthropic';

export const llm = new ChatAnthropic({
  model: process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-5',
  maxTokens: 1024,
  maxRetries: 3,
});

export const fastLlm = new ChatAnthropic({
  model: process.env.ANTHROPIC_MODEL ?? 'claude-haiku-4-5',
  temperature: 0,
  maxRetries: 3,
});
