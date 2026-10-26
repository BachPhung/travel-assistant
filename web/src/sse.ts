export type SseMessage = { event: string; data: string };

/** Splits a text/event-stream body into messages as they arrive */
export async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<SseMessage> {
  const reader = body.getReader();
  // One decoder for the whole stream: { stream: true } keeps a multi-byte character (Vietnamese
  // letters are 2–3 bytes) that is split across two reads instead of turning it into "�"
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      // A read may hold half an event or several; an event ends at a blank line
      let end: number;
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const message = parseEvent(buffer.slice(0, end));
        buffer = buffer.slice(end + 2);
        if (message) yield message;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function parseEvent(raw: string): SseMessage | null {
  const lines = raw.split('\n').filter((line) => !line.startsWith(':')); // ": ping" keep-alives
  const event =
    lines
      .find((l) => l.startsWith('event:'))
      ?.slice(6)
      .trim() ?? 'message';
  const data = lines.filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart());
  return data.length ? { event, data: data.join('\n') } : null;
}
