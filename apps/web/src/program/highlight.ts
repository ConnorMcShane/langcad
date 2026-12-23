// Colours for program text. A line is split into plain parts; nothing here decides whether the program is right.

export type TokenKind = 'comment' | 'string' | 'number' | 'keyword' | 'step' | 'setting' | 'plain';

const TOKEN = /(#.*$)|("(?:[^"\\]|\\.)*"?)|(-?\b\d+(?:\.\d+)?(?:\s?(?:mm|cm|in|deg)\b)?)|(\b(?:param|variant|sketch|true|false)\b)|([A-Za-z_][\w]*)(?=\s*\()|([A-Za-z_][\w]*)(?=\s*:)/g;
const KINDS: readonly TokenKind[] = ['comment', 'string', 'number', 'keyword', 'step', 'setting'];

export function highlightLine(line: string): { readonly kind: TokenKind; readonly text: string }[] {
  const out: { kind: TokenKind; text: string }[] = [];
  let at = 0;
  for (const m of line.matchAll(TOKEN)) {
    if (m.index > at) out.push({ kind: 'plain', text: line.slice(at, m.index) });
    out.push({ kind: KINDS[m.slice(1).findIndex((g) => g !== undefined)] ?? 'plain', text: m[0] });
    at = m.index + m[0].length;
  }
  if (at < line.length) out.push({ kind: 'plain', text: line.slice(at) });
  return out;
}
