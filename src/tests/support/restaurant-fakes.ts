// Recorded-looking Claude responses as plain objects, and a fake `send`
import type { SearchBody, TurnMessage } from '../../restaurants/search.ts';

export const textBlock = (text: string) => ({ type: 'text', text });

export const page = (url: string, title = 'A page', pageAge: string | null = null) => ({
  url,
  title,
  pageAge,
});

export const resultBlock = (pages: readonly ReturnType<typeof page>[]) => ({
  type: 'web_search_tool_result',
  tool_use_id: 'srvtoolu_1',
  content: pages.map(({ url, title, pageAge }) => ({
    type: 'web_search_result',
    url,
    title,
    page_age: pageAge,
    encrypted_content: 'x',
  })),
});

export const errorBlock = (code: string) => ({
  type: 'web_search_tool_result',
  tool_use_id: 'srvtoolu_2',
  content: { type: 'web_search_tool_result_error', error_code: code },
});

export const usage = (inputTokens: number, searches: number) => ({
  input_tokens: inputTokens,
  output_tokens: 1000,
  cache_creation_input_tokens: null,
  cache_read_input_tokens: null,
  server_tool_use: { web_search_requests: searches },
});

export const link = (url: string, overrides: Record<string, unknown> = {}) => ({
  url,
  ownSite: false,
  suggestedDate: null,
  dateBasis: null,
  ...overrides,
});

export const modelPlace = (overrides: Record<string, unknown> = {}) => ({
  name: 'Quán A',
  address: '1 Hàng Bạc, Hoàn Kiếm',
  area: 'Hoàn Kiếm',
  dishes: 'phở',
  quote: 'Quán A mới mở ở Hàng Bạc',
  why: 'Mới mở trong tháng này.',
  links: [link('https://vnexpress.net/quan-a')],
  ...overrides,
});

export const answerText = (places: unknown[]) =>
  `\`\`\`json\n${JSON.stringify({ places })}\n\`\`\``;

/** A finished turn: the search results, then the answer */
export function answer(places: unknown[], blocks: object[] = [], searches = 1) {
  const content: object[] = [
    resultBlock([page('https://vnexpress.net/quan-a')]),
    ...blocks,
    textBlock(answerText(places)),
  ];
  return { content, stop_reason: 'end_turn', usage: usage(2000, searches) };
}

/** Answers each request with the next message, and keeps what was sent */
export function scriptedSend(messages: readonly TurnMessage<object>[]) {
  const bodies: SearchBody<object>[] = [];
  const send = (body: SearchBody<object>): Promise<TurnMessage<object>> => {
    bodies.push(body);
    const message = messages[bodies.length - 1];
    return message ? Promise.resolve(message) : Promise.reject(new Error('unexpected request'));
  };
  return { send, bodies };
}
