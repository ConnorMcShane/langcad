// Server-sent events: a parser for upstream provider streams, and a writer for the browser stream.

export interface SseMessage {
  event?: string;
  data: string;
}

// Parses an SSE byte stream. Accepts LF, CRLF and CR line endings, joins multi-line data with LF,
// and ignores comments. A message is emitted only when its blank-line terminator arrives.
export async function* parseSse(chunks: AsyncIterable<Uint8Array | string>): AsyncGenerator<SseMessage> {
  const decoder = new TextDecoder();
  let buf = '';
  let event: string | undefined;
  let data: string[] = [];
  let hasData = false;

  const dispatch = (): SseMessage | undefined => {
    if (!hasData) {
      event = undefined;
      return undefined;
    }
    const msg: SseMessage = { data: data.join('\n') };
    if (event !== undefined) msg.event = event;
    event = undefined;
    data = [];
    hasData = false;
    return msg;
  };

  const handleLine = (line: string): SseMessage | undefined => {
    if (line === '') return dispatch();
    if (line.startsWith(':')) return undefined;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') event = value;
    else if (field === 'data') {
      data.push(value);
      hasData = true;
    }
    return undefined;
  };

  for await (const chunk of chunks) {
    buf += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    let idx: number;
    while ((idx = buf.search(/[\r\n]/)) !== -1) {
      const ch = buf[idx];
      // A CR at the very end may be the first half of a CRLF that arrives in the next chunk.
      if (ch === "\r" && idx + 1 === buf.length) break;
      const len = ch === "\r" && buf[idx + 1] === "\n" ? 2 : 1;
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + len);
      const msg = handleLine(line);
      if (msg) yield msg;
    }
  }
  buf += decoder.decode();
  if (buf.length > 0) {
    const msg = handleLine(buf.replace(/\r$/, ''));
    if (msg) yield msg;
  }
  const last = dispatch();
  if (last) yield last;
}

// Formats one SSE message. JSON payloads are single-line, so no data splitting is needed.
export function formatSse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}
