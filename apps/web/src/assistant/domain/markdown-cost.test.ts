// Cost and safety of the reply parser on hostile model output. Each input is about 200 KB, and each must parse within
// a fixed budget. The budget is generous for a CI machine; the old parser took 60 to 85 seconds on the same inputs.
import { describe, expect, it } from 'vitest';
import { MAX_QUOTE_DEPTH, parseBlocks, parseInline, parseMarkdownIncremental, type Block } from './markdown';

const SIZE = 200_000;
const BUDGET_MS = 1500;

function repeatTo(unit: string, size = SIZE): string {
  return unit.repeat(Math.ceil(size / unit.length)).slice(0, size);
}

function timed(fn: () => unknown): number {
  const t0 = performance.now();
  fn();
  return performance.now() - t0;
}

const hostile: Record<string, string> = {
  'unclosed emphasis markers': repeatTo('*a '),
  'unclosed underscore markers': repeatTo('_a '),
  'doubled emphasis markers': repeatTo('**a '),
  'a heading followed by spaces and text': '# ' + ' '.repeat(SIZE) + 'x',
  'a heading with spaces before a closing run': '# x' + ' '.repeat(SIZE) + 'y',
  'a heading of many hashes': repeatTo('## x #'),
  'an unclosed code fence with a long line': '```' + 'a'.repeat(SIZE) + '`',
  'unmatched backtick runs of many lengths': Array.from({ length: 600 }, (_, k) => '`'.repeat((k % 40) + 1) + 'x').join(' ').padEnd(SIZE, ' '),
  'many unclosed link openers': repeatTo('[a'),
  'many link targets that never close': repeatTo('[a](b'),
  'a bullet list with long continuation lines': '- item\n' + repeatTo('  continued text\n'),
  'a long single-line list of bullets': repeatTo('- x '),
  'a numbered list': repeatTo('1. x\n'),
  'nested quote markers on one line': repeatTo('> '),
  'nested quote markers over many lines': repeatTo('>\n'),
  'a rule-like line with many spaces': '-' + ' '.repeat(SIZE) + 'x',
  'mixed markers': repeatTo('*_`[**~'),
};

describe('reply parser cost on 200 KB of hostile input', () => {
  for (const [name, input] of Object.entries(hostile)) {
    it(`parses ${name} within the budget`, () => {
      expect(input.length).toBeGreaterThanOrEqual(SIZE - 10);
      const ms = timed(() => parseBlocks(input));
      expect(ms, `${name} took ${Math.round(ms)} ms`).toBeLessThan(BUDGET_MS);
    });
  }

  it('parses a long run of inline markers within the budget', () => {
    const ms = timed(() => parseInline(repeatTo('*_[a](b `c ')));
    expect(ms).toBeLessThan(BUDGET_MS);
  });
});

function depthOf(blocks: readonly Block[]): number {
  let max = 0;
  for (const b of blocks) {
    if (b.kind === 'quote') max = Math.max(max, 1 + depthOf(b.children));
  }
  return max;
}

describe('nesting is capped, and deeper levels show as text', () => {
  it('does not overflow the stack on 1,500 nested quote markers', () => {
    const blocks = parseBlocks('>'.repeat(1500) + ' deep');
    expect(depthOf(blocks)).toBeLessThanOrEqual(MAX_QUOTE_DEPTH);
    // The markers beyond the cap are still on screen as text.
    const text = JSON.stringify(blocks);
    expect(text).toContain('>>>>');
  });

  it('keeps the quote depth cap when quotes are on separate lines', () => {
    const blocks = parseBlocks(Array.from({ length: 50 }, (_, k) => '>'.repeat(k + 1) + ' level').join('\n'));
    expect(depthOf(blocks)).toBeLessThanOrEqual(MAX_QUOTE_DEPTH);
  });

  it('caps emphasis nesting and keeps the markers as text', () => {
    const inline = parseInline('*'.repeat(40) + 'x' + '*'.repeat(40));
    const flat = JSON.stringify(inline);
    expect(flat).toContain('x');
    let depth = 0;
    let node: unknown = inline;
    const walk = (nodes: unknown): number => {
      if (!Array.isArray(nodes)) return 0;
      let d = 0;
      for (const n of nodes as Array<{ children?: unknown }>) d = Math.max(d, n.children ? 1 + walk(n.children) : 0);
      return d;
    };
    depth = walk(node);
    expect(depth).toBeLessThanOrEqual(5);
  });
});

describe('incremental parsing equals a full parse', () => {
  const samples = [
    '# Title\n\nSome *text* with `code` and [a link](https://example.com).\n\n- one\n- two\n  continued\n\n> quoted\n> more\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\n1. first\n2. second\n\n---\n\nEnd.',
    'Para one\nstill one\n\n```\nunclosed fence\n\nblank above is code',
    '> outer\n>> inner\n>>> deeper\n\ntail',
    '- a\n\n- b\n\n# after\r\nwindows line endings\r\n',
  ];

  for (const sample of samples) {
    it(`matches for every split of: ${JSON.stringify(sample.slice(0, 40))}`, () => {
      const want = parseBlocks(sample);
      for (let cut = 0; cut <= sample.length; cut++) {
        let cache: ReturnType<typeof parseMarkdownIncremental>['cache'] | undefined;
        const first = parseMarkdownIncremental(sample.slice(0, cut), undefined);
        cache = first.cache;
        const got = parseMarkdownIncremental(sample, cache).blocks;
        expect(got, `cut at ${cut}`).toEqual(want);
      }
    });
  }

  it('streams a long reply in chunks within the budget, and reuses finished blocks', () => {
    const paragraphs = Array.from({ length: 400 }, (_, k) => `Paragraph ${k} with *emphasis* and a [link](https://example.com/${k}).`).join('\n\n');
    let cache: ReturnType<typeof parseMarkdownIncremental>['cache'] | undefined;
    const ms = timed(() => {
      for (let end = 0; end <= paragraphs.length; end += 500) {
        const r = parseMarkdownIncremental(paragraphs.slice(0, end), cache);
        cache = r.cache;
      }
    });
    expect(ms).toBeLessThan(BUDGET_MS);
    expect(cache?.blocks.length).toBeGreaterThan(300);
    expect(parseMarkdownIncremental(paragraphs, cache).blocks).toEqual(parseBlocks(paragraphs));
  });
});
