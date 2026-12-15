import { describe, expect, it } from 'vitest';
import { parseBlocks, parseInline, safeHref, type Inline } from './markdown';

const text = (s: string): Inline => ({ kind: 'text', text: s });

describe('safeHref', () => {
  it('keeps http and https only', () => {
    expect(safeHref('https://example.com/a')).toBe('https://example.com/a');
    expect(safeHref('http://example.com')).toBe('http://example.com/');
    expect(safeHref('javascript:alert(1)')).toBeUndefined();
    expect(safeHref('data:text/html;base64,PGgxPg==')).toBeUndefined();
    expect(safeHref('/relative')).toBeUndefined();
    expect(safeHref('vbscript:msgbox')).toBeUndefined();
  });
});

describe('parseInline', () => {
  it('keeps raw HTML as plain text', () => {
    expect(parseInline('<img src=x onerror=alert(1)> <script>x</script>')).toEqual([
      text('<img src=x onerror=alert(1)> <script>x</script>'),
    ]);
  });

  it('turns unsafe links into their words, without a target', () => {
    expect(parseInline('[click](javascript:alert(1))')).toEqual([text('click')]);
  });

  it('keeps safe links', () => {
    expect(parseInline('see [docs](https://example.com)')).toEqual([
      text('see '),
      { kind: 'link', href: 'https://example.com/', children: [text('docs')] },
    ]);
  });

  it('shows image markdown as its description, not as a picture', () => {
    expect(parseInline('![a bracket](https://example.com/x.png)')).toEqual([text('a bracket')]);
  });

  it('parses code spans without interpreting their contents', () => {
    expect(parseInline('use `**not bold**` here')).toEqual([
      text('use '),
      { kind: 'code', text: '**not bold**' },
      text(' here'),
    ]);
  });

  it('parses strong and emphasis, and leaves unmatched markers alone', () => {
    expect(parseInline('a **bold** and *soft* and _also_')).toEqual([
      text('a '),
      { kind: 'strong', children: [text('bold')] },
      text(' and '),
      { kind: 'em', children: [text('soft')] },
      text(' and '),
      { kind: 'em', children: [text('also')] },
    ]);
    expect(parseInline('5 * 3 * ')).toEqual([text('5 * 3 * ')]);
    expect(parseInline('snake_case_name')).toEqual([text('snake_case_name')]);
  });

  it('honours backslash escapes', () => {
    expect(parseInline('\\*not em\\*')).toEqual([text('*not em*')]);
  });

  it('turns a newline into a break inside a paragraph', () => {
    expect(parseInline('one\ntwo')).toEqual([text('one'), { kind: 'break' }, text('two')]);
  });

  it('stops nesting at a fixed depth', () => {
    const deep = '**'.repeat(20) + 'x' + '**'.repeat(20);
    expect(() => parseInline(deep)).not.toThrow();
  });
});

describe('parseBlocks', () => {
  it('parses headings, paragraphs and rules', () => {
    expect(parseBlocks('## Title\n\nFirst line\nsecond line\n\n---')).toEqual([
      { kind: 'heading', level: 2, children: [text('Title')] },
      { kind: 'paragraph', children: [text('First line'), { kind: 'break' }, text('second line')] },
      { kind: 'rule' },
    ]);
  });

  it('parses bullet and numbered lists, with indented continuation lines', () => {
    expect(parseBlocks('- one\n- two\n   more of two\n\n1. first\n2. second')).toEqual([
      {
        kind: 'list',
        ordered: false,
        items: [[text('one')], [text('two'), { kind: 'break' }, text('more of two')]],
      },
      {
        kind: 'list',
        ordered: true,
        items: [[text('first')], [text('second')]],
      },
    ]);
  });

  it('keeps fenced code literal, including HTML inside it', () => {
    expect(parseBlocks('```js\nconst x = "<b>hi</b>";\n```')).toEqual([
      { kind: 'code', lang: 'js', text: 'const x = "<b>hi</b>";' },
    ]);
  });

  it('treats an unclosed fence as code up to the end, so a streaming reply renders', () => {
    expect(parseBlocks('```\nline one\nline two')).toEqual([{ kind: 'code', lang: '', text: 'line one\nline two' }]);
  });

  it('closes a fence only with a fence at least as long as the opener', () => {
    expect(parseBlocks('````\n```\nstill code\n````\nafter')).toEqual([
      { kind: 'code', lang: '', text: '```\nstill code' },
      { kind: 'paragraph', children: [text('after')] },
    ]);
  });

  it('parses quotes recursively', () => {
    expect(parseBlocks('> quoted **text**\n> second')).toEqual([
      {
        kind: 'quote',
        children: [{ kind: 'paragraph', children: [text('quoted '), { kind: 'strong', children: [text('text')] }, { kind: 'break' }, text('second')] }],
      },
    ]);
  });

  it('limits headings to levels one to six', () => {
    const [block] = parseBlocks('###### deep');
    expect(block).toMatchObject({ kind: 'heading', level: 6 });
    // Seven or more hashes are not a heading, as in CommonMark.
    expect(parseBlocks('####### deep')[0]).toMatchObject({ kind: 'paragraph' });
  });

  it('accepts CRLF text and empty input', () => {
    expect(parseBlocks('a\r\nb')).toEqual([{ kind: 'paragraph', children: [text('a'), { kind: 'break' }, text('b')] }]);
    expect(parseBlocks('')).toEqual([]);
  });

  it('does not produce blocks from raw HTML', () => {
    expect(parseBlocks('<img src=x onerror=alert(1)>')).toEqual([
      { kind: 'paragraph', children: [text('<img src=x onerror=alert(1)>')] },
    ]);
  });
});
