import 'dotenv/config';
import { ChatAnthropic } from '@langchain/anthropic';

// graph.stream() forces every model call to stream, and Anthropic's streamed tool-call JSON
// fails to parse in withStructuredOutput (OUTPUT_PARSING_FAILURE). Passing
// `disableStreaming: true` to the constructor is ignored by @langchain/core 1.2.x, so the
// flag is set as a class field instead.
class NonStreamingChatAnthropic extends ChatAnthropic {
  override disableStreaming = true;
}

export const llm = new ChatAnthropic({
  model: process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-5',
  maxTokens: 1024,
  maxRetries: 3,
});

// Only used for structured output inside the graph; never streamed to the user
export const fastLlm = new NonStreamingChatAnthropic({
  model: process.env.ANTHROPIC_MODEL ?? 'claude-haiku-4-5',
  temperature: 0,
  maxRetries: 3,
});
