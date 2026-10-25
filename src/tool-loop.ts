import {
  type BaseMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from '@langchain/core/messages';
import { answerModel } from './llm.ts';
import { tools, toolsByName } from './tools/tools.ts';

const llmWithTools = answerModel.bindTools(tools);

const message: BaseMessage[] = [
  new SystemMessage(
    "You are a travel agent. You are given a user's request and you need to help them plan their trip. You have the following tools available to you: " +
      tools.map((tool) => tool.name).join(', '),
  ),
  new HumanMessage('What is the monthly average temperature for Tokyo in October 2026?'),
];

for (let step = 0; step < 3; step++) {
  const ai = await llmWithTools.invoke(message);
  message.push(ai);
  console.log(`Step ${step + 1}:`, ai.content);
  if (!ai.tool_calls?.length) {
    console.log('Answer:', ai.text);
    console.log('Token:', ai.usage_metadata);
    break;
  }

  for (const call of ai.tool_calls) {
    console.log('Tool call:', call, 'with args:', call.args);
    const tool = toolsByName[call.name];
    if (!tool) {
      message.push(
        new ToolMessage({
          tool_call_id: call.id ?? call.name,
          content: `Unknown tool: ${call.name}`,
        }),
      );
      continue;
    }
    const toolMessage = await tool.invoke(call);
    console.log('Tool message:', toolMessage);
    message.push(toolMessage);
  }
}
