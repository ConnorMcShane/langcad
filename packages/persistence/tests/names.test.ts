import { describe, expect, it } from 'vitest';
import { checkName, safeFileStem } from '../src/names';

describe('file names derived from project names', () => {
  it('keeps ordinary names', () => {
    expect(safeFileStem('Bracket v2')).toBe('Bracket v2');
  });

  it('replaces characters that are unsafe in file names', () => {
    expect(safeFileStem('a/b\\c:d*e?f"g<h>i|j')).toBe('a-b-c-d-e-f-g-h-i-j');
  });

  it('never produces "." or ".." (a path that points at a directory)', () => {
    expect(safeFileStem('..')).toBe('project');
    expect(safeFileStem('.')).toBe('project');
    expect(safeFileStem('.. ')).toBe('project');
  });

  it('prefixes reserved Windows device names, with or without an extension', () => {
    expect(safeFileStem('CON')).toBe('_CON');
    expect(safeFileStem('con.txt')).toBe('_con.txt');
    expect(safeFileStem('LPT9 ')).toBe('_LPT9');
    expect(safeFileStem('com1')).toBe('_com1');
    expect(safeFileStem('NUL')).toBe('_NUL');
    expect(safeFileStem('CONSOLE')).toBe('CONSOLE');
  });

  it('removes bidirectional override and isolate characters, which can disguise a file extension', () => {
    expect(safeFileStem('name‮gnp.exe')).toBe('namegnp.exe');
    expect(safeFileStem('a⁦b⁩c')).toBe('abc');
    expect(safeFileStem('x‏y؜z')).toBe('xyz');
  });

  it('drops trailing dots and spaces, which Windows strips silently', () => {
    expect(safeFileStem('trailing. ')).toBe('trailing');
  });

  it('caps the length and falls back to "project" when nothing is left', () => {
    expect(safeFileStem('x'.repeat(300)).length).toBe(100);
    expect(safeFileStem('\u0007\u0008')).toBe('project');
  });
});

describe('project names', () => {
  it('refuses bidirectional override characters, which make a name read differently from its bytes', () => {
    expect(checkName('a‮b')).toMatchObject({ ok: false, error: { code: 'INVALID_NAME' } });
    expect(checkName('a⁧b')).toMatchObject({ ok: false, error: { code: 'INVALID_NAME' } });
  });
});
