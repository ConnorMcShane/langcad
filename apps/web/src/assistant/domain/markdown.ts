// A small Markdown parser for assistant replies. It returns plain data, and the view renders it with React text nodes,
// so no HTML from a reply ever reaches the DOM. Raw HTML stays as text. Links are kept only for http and https.
// Partial input (a reply still streaming) is valid: an unclosed code fence runs to the end of the text.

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

/** Returns the href when it is a plain http or https URL, otherwise undefined. */
export function safeHref(raw: string): string | undefined {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : undefined;
  } catch {
    return undefined;
  }
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const BULLET = /^ {0,3}[-*+]\s+(.*)$/;
const NUMBERED = /^ {0,3}\d{1,9}[.)]\s+(.*)$/;

function isBlockStart(line: string): boolean {
  return (
    FENCE_OPEN.test(line) ||
    HEADING.test(line) ||
    RULE.test(line) ||
    QUOTE.test(line) ||
    BULLET.test(line) ||
    NUMBERED.test(line)
  );
}

export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (line.trim() === '') {
      i++;
      continue;
    }

    const fence = FENCE_OPEN.exec(line);
    if (fence) {
      const marker = fence[1] ?? '```';
      const closing = new RegExp(`^ {0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}\\s*$`);
      const body: string[] = [];
      i++;
      while (i < lines.length && !closing.test(lines[i] ?? '')) {
        body.push(lines[i] ?? '');
        i++;
      }
      i++; // the closing fence, or the end of the text while streaming
      out.push({ kind: 'code', lang: (fence[2] ?? '').slice(0, 32), text: body.join('\n') });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      const level = Math.min(6, heading[1]?.length ?? 1) as 1 | 2 | 3 | 4 | 5 | 6;
      out.push({ kind: 'heading', level, children: parseInline(heading[2] ?? '') });
      i++;
      continue;
    }

    if (RULE.test(line)) {
      out.push({ kind: 'rule' });
      i++;
      continue;
    }

    if (QUOTE.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i] ?? '')) {
        quoted.push((QUOTE.exec(lines[i] ?? '')?.[1] ?? ''));
        i++;
      }
      out.push({ kind: 'quote', children: parseBlocks(quoted.join('\n')) });
      continue;
    }

    const bullet = BULLET.test(line);
    const numbered = NUMBERED.test(line);
    if (bullet || numbered) {
      const ordered = numbered && !bullet;
      const items: Inline[][] = [];
      const itemRe = ordered ? NUMBERED : BULLET;
      while (i < lines.length) {
        const cur = lines[i] ?? '';
        const m = itemRe.exec(cur);
        if (m) {
          items.push(parseInline(m[1] ?? ''));
          i++;
          continue;
        }
        // An indented, non-blank line continues the current item.
        if (items.length > 0 && /^\s{2,}\S/.test(cur)) {
          const last = items[items.length - 1] ?? [];
          items[items.length - 1] = [...last, { kind: 'break' }, ...parseInline(cur.trim())];
          i++;
          continue;
        }
        break;
      }
      out.push({ kind: 'list', ordered, items });
      continue;
    }

    const para: string[] = [];
    while (i < lines.length && (lines[i] ?? '').trim() !== '' && (para.length === 0 || !isBlockStart(lines[i] ?? ''))) {
      para.push(lines[i] ?? '');
      i++;
    }
    out.push({ kind: 'paragraph', children: parseInline(para.join('\n')) });
  }
  return out;
}

const ESCAPABLE = /[\\`*_{}[\]()#+\-.!>|~]/;
const LINK = /^!?\[([^\]\n]{0,300})\]\(((?:[^()\s]|\([^()\s]*\)){1,2000})(?:\s+"[^"\n]{0,200}")?\)/;

function pushText(out: Inline[], text: string): void {
  const last = out[out.length - 1];
  if (last && last.kind === 'text') last.text += text;
  else if (text !== '') out.push({ kind: 'text', text });
}

/** Inline markup: code spans, strong, emphasis, links, escapes and line breaks. Unmatched markers stay as text. */
export function parseInline(text: string, depth = 0): Inline[] {
  const out: Inline[] = [];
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
      const close = text.indexOf(fence, i + run);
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

    if (depth < 4 && (text.startsWith('**', i) || text.startsWith('__', i))) {
      const delim = text.slice(i, i + 2);
      const close = text.indexOf(delim, i + 2);
      if (close > i + 2) {
        out.push({ kind: 'strong', children: parseInline(text.slice(i + 2, close), depth + 1) });
        i = close + 2;
        continue;
      }
    }

    // Underscores inside a word (snake_case) are not emphasis. Asterisks may be.
    const wordBefore = ch === '_' && i > 0 && /[\p{L}\p{N}]/u.test(text[i - 1] ?? '');
    if (depth < 4 && (ch === '*' || ch === '_') && !wordBefore && (text[i + 1] ?? ' ') !== ' ') {
      let close = text.indexOf(ch, i + 1);
      while (close !== -1 && (text[close + 1] === ch || text[close - 1] === ' ' || (ch === '_' && /[\p{L}\p{N}]/u.test(text[close + 1] ?? '')))) {
        close = text.indexOf(ch, close + 1);
      }
      if (close > i + 1) {
        out.push({ kind: 'em', children: parseInline(text.slice(i + 1, close), depth + 1) });
        i = close + 1;
        continue;
      }
    }

    if (ch === '[' || (ch === '!' && text[i + 1] === '[')) {
      const m = LINK.exec(text.slice(i));
      if (m) {
        const label = m[1] ?? '';
        const href = safeHref(m[2] ?? '');
        if (ch === '!') {
          pushText(out, label); // images are not loaded; their description is shown
        } else if (href !== undefined && depth < 4) {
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
