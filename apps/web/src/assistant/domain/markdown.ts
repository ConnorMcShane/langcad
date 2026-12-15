// A small Markdown parser for assistant replies. It returns plain data, and the view renders it with React text nodes,
// so no HTML from a reply ever reaches the DOM. Raw HTML stays as text. Links are kept only for http and https.
// Partial input (a reply still streaming) is valid: an unclosed code fence runs to the end of the text.
//
// Cost: every pass is linear in the input. The block reader never looks back, and the inline reader memoises its
// searches, so hostile input cannot make it quadratic. Nesting is capped: deeper quotes and emphasis show as text.
// Streaming uses parseMarkdownIncremental, which parses each finished block once and only the open block again.

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'strong'; children: Inline[] }
  | { kind: 'em'; children: Inline[] }
  | { kind: 'link'; href: string; children: Inline[] }
  | { kind: 'break' };

export type Block =
  | { kind: 'paragraph'; children: Inline[] }
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; children: Inline[] }
  | { kind: 'list'; ordered: boolean; items: Inline[][] }
  | { kind: 'code'; lang: string; text: string }
  | { kind: 'quote'; children: Block[] }
  | { kind: 'rule' };

/** How deeply block quotes may nest. A deeper ">" is shown as plain text. */
export const MAX_QUOTE_DEPTH = 4;
/** How deeply emphasis, strong and links may nest. Deeper markers are shown as plain text. */
const MAX_INLINE_DEPTH = 4;

/** Returns the href when it is a plain http or https URL, otherwise undefined. */
export function safeHref(raw: string): string | undefined {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : undefined;
  } catch {
    return undefined;
  }
}

// ---- Block recognisers. Each one reads a single line with plain index work, so none can backtrack. ----

/** Spaces allowed before a block marker: up to three. Returns how many there are. */
function indentOf(line: string): number {
  let k = 0;
  while (k < 3 && line.charCodeAt(k) === 32) k++;
  return k;
}

function isSpace(ch: string | undefined): boolean {
  return ch === ' ' || ch === '\t';
}

interface Fence {
  char: '`' | '~';
  run: number;
  lang: string;
}

/** An opening code fence: three or more backticks or tildes. A backtick fence's info string may not hold a backtick. */
function fenceOpen(line: string): Fence | undefined {
  const k = indentOf(line);
  const ch = line[k];
  if (ch !== '`' && ch !== '~') return undefined;
  let n = k;
  while (line[n] === ch) n++;
  const run = n - k;
  if (run < 3) return undefined;
  const info = line.slice(n);
  if (info.includes('`')) return undefined;
  const lang = info.trim().split(/\s/, 1)[0] ?? '';
  return { char: ch, run, lang };
}

/** A line that closes the fence: the same character, at least as many times, and nothing else. */
function closesFence(line: string, f: Fence): boolean {
  const k = indentOf(line);
  let n = k;
  while (line[n] === f.char) n++;
  if (n - k < f.run) return false;
  for (let j = n; j < line.length; j++) if (!isSpace(line[j])) return false;
  return true;
}

/** An ATX heading: one to six hashes, then a space, then text with an optional closing run of hashes. */
function headingOf(line: string): { level: 1 | 2 | 3 | 4 | 5 | 6; text: string } | undefined {
  const k = indentOf(line);
  let h = k;
  while (line[h] === '#') h++;
  const level = h - k;
  if (level < 1 || level > 6 || !isSpace(line[h])) return undefined;
  let body = line.slice(h).trim();
  let j = body.length;
  while (j > 0 && body[j - 1] === '#') j--;
  if (j < body.length) {
    if (j === 0) body = '';
    else if (isSpace(body[j - 1])) body = body.slice(0, j).trimEnd();
  }
  return { level: level as 1 | 2 | 3 | 4 | 5 | 6, text: body };
}

/** A thematic break: three or more of one of -, *, _, with optional spaces between, and nothing else. */
function isRule(line: string): boolean {
  const k = indentOf(line);
  const ch = line[k];
  if (ch !== '-' && ch !== '*' && ch !== '_') return false;
  let count = 0;
  for (let j = k; j < line.length; j++) {
    const c = line[j];
    if (c === ch) count++;
    else if (!isSpace(c)) return false;
  }
  return count >= 3;
}

/** A bullet item. Returns the text after the marker and its spaces. */
function bulletOf(line: string): string | undefined {
  const k = indentOf(line);
  const ch = line[k];
  if ((ch !== '-' && ch !== '*' && ch !== '+') || !isSpace(line[k + 1])) return undefined;
  return line.slice(k + 1).replace(/^\s+/, '');
}

/** A numbered item: one to nine digits, then "." or ")", a space, and the text. */
function numberedOf(line: string): string | undefined {
  const k = indentOf(line);
  let n = k;
  while (n < line.length && n - k < 10 && line.charCodeAt(n) >= 48 && line.charCodeAt(n) <= 57) n++;
  const digits = n - k;
  if (digits < 1 || digits > 9) return undefined;
  if ((line[n] !== '.' && line[n] !== ')') || !isSpace(line[n + 1])) return undefined;
  return line.slice(n + 1).replace(/^\s+/, '');
}

/** A quote line. Returns the text after ">" and one optional space. */
function quoteOf(line: string): string | undefined {
  const k = indentOf(line);
  if (line[k] !== '>') return undefined;
  const rest = line.slice(k + 1);
  return isSpace(rest[0]) ? rest.slice(1) : rest;
}

function isBlockStart(line: string, depth: number): boolean {
  return (
    fenceOpen(line) !== undefined ||
    headingOf(line) !== undefined ||
    isRule(line) ||
    (depth < MAX_QUOTE_DEPTH && quoteOf(line) !== undefined) ||
    bulletOf(line) !== undefined ||
    numberedOf(line) !== undefined
  );
}

// ---- Block reader ----

/**
 * One finished top-level block. `next` is where reading resumes. `stop` is the last line the reader had to look at to
 * decide the block was over. A block is final only when every line it looked at is complete.
 */
interface Read {
  block: Block;
  next: number;
  stop: number;
}

function readBlocks(lines: readonly string[], from: number, depth: number): Read[] {
  const out: Read[] = [];
  let i = from;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (line.trim() === '') {
      i++;
      continue;
    }

    const fence = fenceOpen(line);
    if (fence) {
      const body: string[] = [];
      let j = i + 1;
      while (j < lines.length && !closesFence(lines[j] ?? '', fence)) {
        body.push(lines[j] ?? '');
        j++;
      }
      const closed = j < lines.length;
      out.push({
        block: { kind: 'code', lang: fence.lang.slice(0, 32), text: body.join('\n') },
        next: closed ? j + 1 : lines.length,
        stop: closed ? j : lines.length,
      });
      i = closed ? j + 1 : lines.length;
      continue;
    }

    const heading = headingOf(line);
    if (heading) {
      out.push({ block: { kind: 'heading', level: heading.level, children: parseInline(heading.text) }, next: i + 1, stop: i });
      i++;
      continue;
    }

    if (isRule(line)) {
      out.push({ block: { kind: 'rule' }, next: i + 1, stop: i });
      i++;
      continue;
    }

    if (depth < MAX_QUOTE_DEPTH && quoteOf(line) !== undefined) {
      const quoted: string[] = [];
      while (i < lines.length && quoteOf(lines[i] ?? '') !== undefined) {
        quoted.push(quoteOf(lines[i] ?? '') ?? '');
        i++;
      }
      out.push({ block: { kind: 'quote', children: readBlocks(quoted, 0, depth + 1).map((r) => r.block) }, next: i, stop: i });
      continue;
    }

    const bullet = bulletOf(line);
    const numbered = bullet === undefined ? numberedOf(line) : undefined;
    if (bullet !== undefined || numbered !== undefined) {
      const ordered = bullet === undefined;
      const items: Inline[][] = [];
      while (i < lines.length) {
        const cur = lines[i] ?? '';
        const text = ordered ? numberedOf(cur) : bulletOf(cur);
        if (text !== undefined) {
          items.push(parseInline(text));
          i++;
          continue;
        }
        // An indented, non-blank line continues the current item. Appended in place, so a long item stays linear.
        if (items.length > 0 && /^\s{2,}\S/.test(cur)) {
          items[items.length - 1]?.push({ kind: 'break' }, ...parseInline(cur.trim()));
          i++;
          continue;
        }
        break;
      }
      out.push({ block: { kind: 'list', ordered, items }, next: i, stop: i });
      continue;
    }

    const para: string[] = [];
    while (i < lines.length && (lines[i] ?? '').trim() !== '' && (para.length === 0 || !isBlockStart(lines[i] ?? '', depth))) {
      para.push(lines[i] ?? '');
      i++;
    }
    out.push({ block: { kind: 'paragraph', children: parseInline(para.join('\n')) }, next: i, stop: i });
  }
  return out;
}

/** Parses a whole reply. */
export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  return readBlocks(lines, 0, 0).map((r) => r.block);
}

/** What a streaming view keeps between updates: the text its finished blocks came from, and those blocks. */
export interface MarkdownCache {
  source: string;
  blocks: Block[];
}

/**
 * Parses a reply that is still arriving. Blocks that can no longer change are reused from the cache and not parsed
 * again. Only the text after them, usually the one open block, is read. The result equals parseBlocks(raw).
 */
export function parseMarkdownIncremental(raw: string, cache?: MarkdownCache): { blocks: Block[]; cache: MarkdownCache } {
  const src = raw.replace(/\r\n?/g, '\n');
  let done: Block[] = [];
  let base = '';
  if (cache && src.startsWith(cache.source)) {
    done = cache.blocks;
    base = cache.source;
  }
  const lines = src.slice(base.length).split('\n');
  const reads = readBlocks(lines, 0, 0);
  const finals: Block[] = [];
  let cut = 0;
  let k = 0;
  for (; k < reads.length; k++) {
    const r = reads[k];
    if (!r || r.stop >= lines.length - 1) break;
    finals.push(r.block);
    cut = r.next;
  }
  const open = reads.slice(k).map((r) => r.block);
  let prefixLength = 0;
  for (let j = 0; j < cut; j++) prefixLength += (lines[j]?.length ?? 0) + 1;
  const nextSource = base + src.slice(base.length, base.length + prefixLength);
  const nextBlocks = finals.length > 0 ? [...done, ...finals] : done;
  return {
    blocks: [...nextBlocks, ...open],
    cache: { source: nextSource, blocks: nextBlocks },
  };
}

// ---- Inline reader ----

const ESCAPABLE = /[\\`*_{}[\]()#+\-.!>|~]/;
// Sticky: matched at the current position only, so a long text is never copied or rescanned per bracket.
const LINK_AT = /!?\[([^\]\n]{0,300})\]\(((?:[^()\s]|\([^()\s]*\)){1,2000})(?:\s+"[^"\n]{0,200}")?\)/y;

function isLetterOrDigit(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
}

function pushText(out: Inline[], text: string): void {
  const last = out[out.length - 1];
  if (last && last.kind === 'text') last.text += text;
  else if (text !== '') out.push({ kind: 'text', text });
}

/**
 * Finds the first occurrence of a string at or after a position. Results are remembered per string. Searches come in
 * increasing positions, so each string is scanned across the text once, not once per marker.
 */
function memoFinder(text: string): (s: string, from: number) => number {
  const memo = new Map<string, { from: number; at: number }>();
  return (s, from) => {
    const m = memo.get(s);
    if (m && from >= m.from && (m.at === -1 || m.at >= from)) return m.at;
    const at = text.indexOf(s, from);
    memo.set(s, { from, at });
    return at;
  };
}

/** Emphasis closes on a marker that is not doubled, not preceded by a space, and (for underscores) not inside a word. */
function validClose(text: string, ch: string, c: number): boolean {
  if (text[c + 1] === ch || text[c - 1] === ' ') return false;
  return !(ch === '_' && isLetterOrDigit(text[c + 1]));
}

function firstValidCloseFinder(text: string): (ch: string, from: number) => number {
  const memo = new Map<string, { from: number; at: number }>();
  return (ch, from) => {
    const m = memo.get(ch);
    if (m && from >= m.from && (m.at === -1 || m.at >= from)) return m.at;
    let c = text.indexOf(ch, from);
    while (c !== -1 && !validClose(text, ch, c)) c = text.indexOf(ch, c + 1);
    memo.set(ch, { from, at: c });
    return c;
  };
}

/** Inline markup: code spans, strong, emphasis, links, escapes and line breaks. Unmatched markers stay as text. */
export function parseInline(text: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  const find = memoFinder(text);
  const findValidClose = firstValidCloseFinder(text);
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i] ?? '';

    if (ch === '\\' && i + 1 < n && ESCAPABLE.test(text[i + 1] ?? '')) {
      pushText(out, text[i + 1] ?? '');
      i += 2;
      continue;
    }

    if (ch === '\n') {
      out.push({ kind: 'break' });
      i++;
      continue;
    }

    if (ch === '`') {
      let run = 0;
      while (text[i + run] === '`') run++;
      const fence = '`'.repeat(run);
      const close = find(fence, i + run);
      if (close !== -1) {
        let body = text.slice(i + run, close);
        if (body.length > 2 && body.startsWith(' ') && body.endsWith(' ')) body = body.slice(1, -1);
        out.push({ kind: 'code', text: body });
        i = close + run;
        continue;
      }
      pushText(out, fence);
      i += run;
      continue;
    }

    if (depth < MAX_INLINE_DEPTH && (text.startsWith('**', i) || text.startsWith('__', i))) {
      const delim = text.slice(i, i + 2);
      const close = find(delim, i + 2);
      if (close > i + 2) {
        out.push({ kind: 'strong', children: parseInline(text.slice(i + 2, close), depth + 1) });
        i = close + 2;
        continue;
      }
    }

    // Underscores inside a word (snake_case) are not emphasis. Asterisks may be.
    const wordBefore = ch === '_' && i > 0 && isLetterOrDigit(text[i - 1]);
    if (depth < MAX_INLINE_DEPTH && (ch === '*' || ch === '_') && !wordBefore && (text[i + 1] ?? ' ') !== ' ') {
      const close = findValidClose(ch, i + 1);
      if (close > i + 1) {
        out.push({ kind: 'em', children: parseInline(text.slice(i + 1, close), depth + 1) });
        i = close + 1;
        continue;
      }
    }

    if (ch === '[' || (ch === '!' && text[i + 1] === '[')) {
      LINK_AT.lastIndex = i;
      const m = LINK_AT.exec(text);
      if (m) {
        const label = m[1] ?? '';
        const href = safeHref(m[2] ?? '');
        if (ch === '!') {
          pushText(out, label); // images are not loaded; their description is shown
        } else if (href !== undefined && depth < MAX_INLINE_DEPTH) {
          out.push({ kind: 'link', href, children: parseInline(label, depth + 1) });
        } else {
          pushText(out, label); // unsafe link: keep the words, drop the target
        }
        i += m[0].length;
        continue;
      }
    }

    pushText(out, ch);
    i++;
  }
  return out;
}
