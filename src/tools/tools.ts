import type { ToolCall, ToolMessage } from '@langchain/core/messages/tool';
import { monthlyAvgTempTool } from './getWeather.ts';

/** The surface the tool loop needs: invoking with a ToolCall yields a ToolMessage. */
export type InvocableTool = {
  name: string;
  invoke(call: ToolCall): Promise<ToolMessage>;
};

export const tools = [monthlyAvgTempTool];

export const toolsByName: Record<string, InvocableTool | undefined> = Object.fromEntries(
  tools.map((tool) => [tool.name, tool] as const),
);
