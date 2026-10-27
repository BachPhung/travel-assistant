import type { ToolCall, ToolMessage } from '@langchain/core/messages/tool';
import { weatherTools } from './weather.js';

/** The surface the tool loop needs: invoking with a ToolCall yields a ToolMessage. */
export type InvocableTool = {
  name: string;
  invoke(call: ToolCall, config?: { signal?: AbortSignal }): Promise<ToolMessage>;
};

export const tools = weatherTools;

export const toolsByName: Record<string, InvocableTool | undefined> = Object.fromEntries(
  tools.map((tool) => [tool.name, tool] as const),
);
