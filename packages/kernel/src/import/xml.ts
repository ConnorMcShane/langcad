/**
 * A small XML reader for 3MF model parts. It reads elements, attributes and the five predefined entities and numeric
 * character references. It does not read text content, and it refuses a DOCTYPE or any entity declaration, so no external
 * or recursive entity can be followed. Depth and element count are bounded. Element names keep their prefix as written;
 * `localName` drops it.
 */
import { InputError } from './zip.js';
import { MAX_XML_DEPTH, MAX_XML_ELEMENTS } from './limits.js';

export interface XmlElement {
  readonly name: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: XmlElement[];
}

export function localName(name: string): string {
  const colon = name.indexOf(':');
  return colon >= 0 ? name.slice(colon + 1) : name;
}

const ENTITIES: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decodeEntities(raw: string): string {
  if (raw.indexOf('&') < 0) return raw;
  return raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (_whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) throw new InputError('The model file has a bad character reference.');
      return String.fromCodePoint(code);
    }
    const known = ENTITIES[body];
    if (known === undefined) throw new InputError(`The model file uses the entity &${body}; which is not allowed.`);
    return known;
  });
}

const NAME = /[A-Za-z_:][-A-Za-z0-9_:.]*/y;
const ATTR = /\s+([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;
const WS = /\s*/y;

/** Parses a whole XML document and returns its root element. Throws InputError (plain words) on anything malformed. */
export function parseXml(text: string): XmlElement {
  let pos = 0;
  let count = 0;
  const fail = (what: string): never => {
    throw new InputError(`The model file is damaged or not XML (${what}).`);
  };
  const skipWs = (): void => {
    WS.lastIndex = pos;
    WS.exec(text);
    pos = WS.lastIndex;
  };

  // Prolog: an optional XML declaration, comments and processing instructions, then the root element.
  const skipMisc = (): void => {
    for (;;) {
      skipWs();
      if (text.startsWith('<?', pos)) {
        const end = text.indexOf('?>', pos + 2);
        if (end < 0) fail('an unclosed processing instruction');
        pos = end + 2;
      } else if (text.startsWith('<!--', pos)) {
        const end = text.indexOf('-->', pos + 4);
        if (end < 0) fail('an unclosed comment');
        pos = end + 3;
      } else if (text.startsWith('<!DOCTYPE', pos) || text.startsWith('<!ENTITY', pos) || text.startsWith('<!ELEMENT', pos) || text.startsWith('<!ATTLIST', pos)) {
        throw new InputError('The model file declares a DTD or entities, which are not allowed in a 3MF model.');
      } else return;
    }
  };

  const parseElement = (depth: number): XmlElement => {
    if (depth > MAX_XML_DEPTH) throw new InputError(`The model file nests deeper than ${MAX_XML_DEPTH} levels. It is refused.`);
    if (++count > MAX_XML_ELEMENTS) throw new InputError(`The model file has more than ${MAX_XML_ELEMENTS.toLocaleString('en-GB')} elements. It is refused.`);
    if (text[pos] !== '<') fail('an element was expected');
    pos += 1;
    NAME.lastIndex = pos;
    const nm = NAME.exec(text);
    if (!nm || nm.index !== pos) return fail('a tag name was expected');
    const name = nm[0]!;
    pos = NAME.lastIndex;
    const attrs: Record<string, string> = {};
    for (;;) {
      ATTR.lastIndex = pos;
      const am = ATTR.exec(text);
      if (!am || am.index !== pos) break;
      const key = am[1]!;
      if (Object.prototype.hasOwnProperty.call(attrs, key)) fail(`attribute ${key} is given twice`);
      attrs[key] = decodeEntities(am[2] ?? am[3] ?? '');
      pos = ATTR.lastIndex;
    }
    skipWs();
    const children: XmlElement[] = [];
    if (text.startsWith('/>', pos)) {
      pos += 2;
      return { name, attrs, children };
    }
    if (text[pos] !== '>') fail(`the tag ${name} is not closed`);
    pos += 1;
    for (;;) {
      const lt = text.indexOf('<', pos);
      if (lt < 0) fail(`the tag ${name} is never closed`);
      pos = lt;
      if (text.startsWith('</', pos)) {
        pos += 2;
        NAME.lastIndex = pos;
        const cm = NAME.exec(text);
        if (!cm || cm.index !== pos || cm[0] !== name) fail(`the tag ${name} is closed by something else`);
        pos = NAME.lastIndex;
        skipWs();
        if (text[pos] !== '>') fail(`the closing tag ${name} is damaged`);
        pos += 1;
        return { name, attrs, children };
      }
      if (text.startsWith('<!--', pos)) {
        const end = text.indexOf('-->', pos + 4);
        if (end < 0) fail('an unclosed comment');
        pos = end + 3;
        continue;
      }
      if (text.startsWith('<![CDATA[', pos)) {
        const end = text.indexOf(']]>', pos + 9);
        if (end < 0) fail('an unclosed CDATA section');
        pos = end + 3;
        continue;
      }
      if (text.startsWith('<?', pos)) {
        const end = text.indexOf('?>', pos + 2);
        if (end < 0) fail('an unclosed processing instruction');
        pos = end + 2;
        continue;
      }
      if (text.startsWith('<!', pos)) throw new InputError('The model file declares a DTD or entities, which are not allowed in a 3MF model.');
      children.push(parseElement(depth + 1));
    }
  };

  skipMisc();
  if (pos >= text.length) fail('it is empty');
  const root = parseElement(1);
  skipMisc();
  if (pos < text.length) fail('there is text after the root element');
  return root;
}

/** The first child with this local name, or undefined. */
export function childNamed(el: XmlElement, local: string): XmlElement | undefined {
  return el.children.find((c) => localName(c.name) === local);
}

/** All children with this local name. */
export function childrenNamed(el: XmlElement, local: string): XmlElement[] {
  return el.children.filter((c) => localName(c.name) === local);
}
