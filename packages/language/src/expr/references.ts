// Identifier references in an expression: listing them with their spans, and rewriting
// them for a parameter rename. Rewrites splice the original text at the recorded spans, so
// the user's spacing and parentheses survive a rename.

import type { Span } from '../core/diagnostics';
import type { Node } from './ast';
import { RESERVED_NAMES } from './ast';
import { parseExpression } from './parse';

export interface IdentifierUse {
  readonly name: string;
  readonly span: Span;
}

function walk(node: Node, visit: (n: Extract<Node, { type: 'ident' }>) => void): void {
  switch (node.type) {
    case 'ident':
      visit(node);
      break;
    case 'call':
      for (const a of node.args) walk(a, visit);
      break;
    case 'unary':
      walk(node.arg, visit);
      break;
    case 'binary':
      walk(node.left, visit);
      walk(node.right, visit);
      break;
    case 'cond':
      walk(node.test, visit);
      walk(node.then, visit);
      walk(node.else, visit);
      break;
    default:
      break;
  }
}

/** Every identifier use in the expression, in source order. Built-in constants are excluded. */
export function identifierUses(src: string): IdentifierUse[] {
  const out: IdentifierUse[] = [];
  walk(parseExpression(src), (n) => {
    if (!RESERVED_NAMES.has(n.name)) out.push({ name: n.name, span: n.span });
  });
  return out.sort((a, b) => a.span.start - b.span.start);
}

/** The distinct identifiers an expression reads. */
export function referencedNames(src: string): Set<string> {
  return new Set(identifierUses(src).map((u) => u.name));
}

/**
 * Rewrites identifier uses according to `renames` (old name to new name). Function names
 * and constants are untouched. The result keeps every character that was not renamed.
 */
export function renameIdentifiers(src: string, renames: ReadonlyMap<string, string>): string {
  const edits: { start: number; end: number; text: string }[] = [];
  walk(parseExpression(src), (n) => {
    const to = renames.get(n.name);
    if (to !== undefined && to !== n.name) edits.push({ start: n.span.start, end: n.span.end, text: to });
  });
  let out = src;
  for (const e of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  }
  return out;
}
