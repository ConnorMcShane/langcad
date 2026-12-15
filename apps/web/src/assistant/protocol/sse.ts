// Incremental server-sent events parser. Bytes arrive in arbitrary pieces, so a line, a CRLF pair or a
// multi-byte character can be split across reads. Feed every decoded piece to push(); complete messages come
// back as they finish. An event that never reaches its blank-line terminator is discarded, as the spec says.

export interface SseMessage {
  /** The event name. Defaults to "message" when the stream does not name one. */
  event: string;
  data: string;
}

const LINE_END = /\r\n|\r|\n/g;

export class SseParser {
  private buffer = '';
  private started = false;
  private eventName: string | undefined;
  private dataLines: string[] = [];

  /** Accepts the next decoded text and returns the messages it completed. */
  push(text: string): SseMessage[] {
    let chunk = text;
    if (!this.started && chunk.length > 0) {
      this.started = true;
      if (chunk.charCodeAt(0) === 0xfeff) chunk = chunk.slice(1); // byte order mark
    }
    this.buffer += chunk;
    const out: SseMessage[] = [];
    let consumed = 0;
    LINE_END.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = LINE_END.exec(this.buffer)) !== null) {
      const line = this.buffer.slice(consumed, match.index);
      // A lone CR at the very end may be the first half of a CRLF. A blank line can be dispatched at once, because
      // a following LF would only add an empty line, which dispatches nothing. Any other line waits for the next piece.
      if (match[0] === '\r' && match.index + 1 === this.buffer.length && line !== '') break;
      consumed = match.index + match[0].length;
      const msg = this.handleLine(line);
      if (msg) out.push(msg);
    }
    this.buffer = this.buffer.slice(consumed);
    return out;
  }

  private handleLine(line: string): SseMessage | undefined {
    if (line === '') return this.dispatch();
    if (line.startsWith(':')) return undefined; // comment, often a keep-alive
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') this.eventName = value;
    else if (field === 'data') this.dataLines.push(value);
    // id, retry and unknown fields are ignored.
    return undefined;
  }

  private dispatch(): SseMessage | undefined {
    if (this.dataLines.length === 0) {
      this.eventName = undefined;
      return undefined;
    }
    const msg: SseMessage = { event: this.eventName ?? 'message', data: this.dataLines.join('\n') };
    this.eventName = undefined;
    this.dataLines = [];
    return msg;
  }
}
