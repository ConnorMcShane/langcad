// A small XML reader for SVG files (P8-05). Pure text in, element tree out: no DOM, no DOMParser, no network. It reads
// elements and their attributes. Text, comments, processing instructions and CDATA are skipped. A DOCTYPE is skipped
// whole, including any internal subset, and entities are not expanded beyond the five predefined ones and numeric
// character references. Anything malformed is an XmlError, with the reason in words.

export interface XmlElement {
  /** The local name: a namespace prefix ("svg:rect") is dropped. */
  readonly name: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: readonly XmlElement[];
}

export class XmlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XmlError';
  }
}

const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Decodes the predefined entities and numeric character references. An unknown entity is kept as written. */
export function decodeXmlText(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return whole;
      return String.fromCodePoint(code);
    }
    return NAMED[body] ?? whole;
  });
}

function localName(qualified: string): string {
  const i = qualified.indexOf(':');
  return i >= 0 ? qualified.slice(i + 1) : qualified;
}

const NAME_CHAR = /[^\s=/>"'<]/;

/** Parses an XML document and returns its root element. Throws XmlError when the text is not well-formed. */
export function parseXml(text: string): XmlElement {
  let i = 0;
  const n = text.length;
  const stack: { name: string; attrs: Record<string, string>; children: XmlElement[] }[] = [];
  let root: XmlElement | null = null;

  function fail(what: string): never {
    throw new XmlError(`${what} (at character ${i + 1})`);
  }

  const readName = (): string => {
    const start = i;
    while (i < n && NAME_CHAR.test(text[i]!)) i++;
    if (i === start) fail('a name is missing');
    return text.slice(start, i);
  };

  const skipSpace = (): void => {
    while (i < n && /\s/.test(text[i]!)) i++;
  };

  const skipPast = (end: string, what: string): void => {
    const at = text.indexOf(end, i);
    if (at < 0) fail(`${what} is not closed`);
    i = at + end.length;
  };

  while (i < n) {
    const lt = text.indexOf('<', i);
    if (lt < 0) break;
    i = lt;
    if (text.startsWith('<?', i)) {
      skipPast('?>', 'a processing instruction');
    } else if (text.startsWith('<!--', i)) {
      i += 4;
      skipPast('-->', 'a comment');
    } else if (text.startsWith('<![CDATA[', i)) {
      i += 9;
      skipPast(']]>', 'a CDATA section');
    } else if (text.startsWith('<!', i)) {
      // A DOCTYPE, with an optional internal subset in square brackets.
      i += 2;
      let depth = 0;
      while (i < n) {
        const c = text[i]!;
        if (c === '[') depth++;
        else if (c === ']') depth--;
        else if (c === '>' && depth <= 0) break;
        i++;
      }
      if (i >= n) fail('a declaration is not closed');
      i++;
    } else if (text.startsWith('</', i)) {
      i += 2;
      const name = localName(readName());
      skipSpace();
      if (text[i] !== '>') fail(`the end tag </${name}> is not closed`);
      i++;
      const open = stack.pop();
      if (!open) fail(`the end tag </${name}> has no start tag`);
      if (open.name !== name) fail(`the end tag </${name}> does not match <${open.name}>`);
      const element: XmlElement = { name: open.name, attrs: open.attrs, children: open.children };
      if (stack.length > 0) stack[stack.length - 1]!.children.push(element);
      else if (root === null) root = element;
      else fail('the document has more than one root element');
    } else {
      i++;
      const name = localName(readName());
      const attrs: Record<string, string> = {};
      let selfClosing = false;
      for (;;) {
        skipSpace();
        if (i >= n) fail(`the start tag <${name}> is not closed`);
        if (text[i] === '>') {
          i++;
          break;
        }
        if (text.startsWith('/>', i)) {
          i += 2;
          selfClosing = true;
          break;
        }
        const attr = readName();
        skipSpace();
        if (text[i] !== '=') fail(`the attribute ${attr} of <${name}> has no value`);
        i++;
        skipSpace();
        const quote = text[i];
        if (quote !== '"' && quote !== "'") fail(`the attribute ${attr} of <${name}> is not quoted`);
        const close = text.indexOf(quote, i + 1);
        if (close < 0) fail(`the attribute ${attr} of <${name}> is not closed`);
        attrs[localName(attr)] = decodeXmlText(text.slice(i + 1, close));
        i = close + 1;
      }
      if (selfClosing) {
        const element: XmlElement = { name, attrs, children: [] };
        if (stack.length > 0) stack[stack.length - 1]!.children.push(element);
        else if (root === null) root = element;
        else fail('the document has more than one root element');
      } else {
        stack.push({ name, attrs, children: [] });
      }
    }
  }
  if (stack.length > 0) throw new XmlError(`the element <${stack[stack.length - 1]!.name}> is never closed`);
  if (root === null) throw new XmlError('the file has no element');
  return root;
}
