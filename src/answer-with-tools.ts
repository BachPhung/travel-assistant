import { ToolMessage, type AIMessage, type BaseMessage } from '@langchain/core/messages';
import type { ToolCall } from '@langchain/core/messages/tool';
import { llm, answerLlmWithTools } from './llm.js';
import { toolsByName } from './tools/tools.js';

const MAX_TOOL_ROUNDS = 3;

// Every model call of the loop carries one of these tags; /chat/stream reads them from the stream
// metadata to tell a tool-calling turn from the final reply (message ids are not guaranteed)
export const ROUND_TAG_PREFIX = 'answer_round:';
const roundTag = (round: number | 'final') => `${ROUND_TAG_PREFIX}${round}`;

const isAbort = (err: unknown) => err instanceof Error && err.name === 'AbortError';

/** Runs one tool call; an unknown tool or a failure is answered as data. Only an abort is thrown */
async function runTool(call: ToolCall, signal?: AbortSignal): Promise<ToolMessage> {
  const id = call.id ?? call.name;
  const tool = toolsByName[call.name];
  if (!tool) return new ToolMessage({ tool_call_id: id, content: `Unknown tool: ${call.name}` });
  try {
    return await tool.invoke({ ...call, id }, { signal });
  } catch (err) {
    if (signal?.aborted || isAbort(err)) throw err; // the request is over: stop, do not call the model again
    console.warn('tool call failed', call.name, err);
    return new ToolMessage({ tool_call_id: id, content: JSON.stringify({ error: String(err) }) });
  }
}

/**
 * The answer model may look things up (weather) before answering: up to MAX_TOOL_ROUNDS rounds of
 * tool calls, then a final reply. Only that final AIMessage is returned, so the thread stores no
 * tool traffic. After the last round the model answers without tools, with what it has.
 */
export async function answerWithTools(
  prompt: BaseMessage[],
  signal?: AbortSignal,
): Promise<AIMessage> {
  const turn: BaseMessage[] = [...prompt];
  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    signal?.throwIfAborted();
    const res = await answerLlmWithTools.invoke(turn, { signal, tags: [roundTag(round)] });
    if (!res.tool_calls?.length) return res;
    const results = await Promise.all(res.tool_calls.map((call) => runTool(call, signal)));
    turn.push(res, ...results);
  }
  signal?.throwIfAborted();
  return llm.invoke(turn, { signal, tags: [roundTag('final')] });
}
