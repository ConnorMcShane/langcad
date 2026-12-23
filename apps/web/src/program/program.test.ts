import { describe, expect, it } from 'vitest';
import { compileProgram } from '@cad/document';
import { highlightLine } from './highlight';
import { buildProblems, textProblems } from './problems';

const PROGRAM = 'param w = 20 mm\ns = sketch(on: XY) {\n  r = rect(center: (0, 0), size: (w, 10))\n}\nplate = extrude(s, distance: 5 mm)\n';

describe('program text in the pane', () => {
  it('colours every part of a line and loses no character', () => {
    for (const line of [...PROGRAM.split('\n'), 'model("a # b") # note', '', '  "open string', 'edges(body.side("x"), parallel: Y)']) {
      expect(highlightLine(line).map((t) => t.text).join('')).toBe(line);
    }
    expect(highlightLine('a = extrude(s, distance: 5 mm) # up').filter((t) => t.kind !== 'plain').map((t) => [t.kind, t.text])).toEqual([
      ['step', 'extrude'],
      ['setting', 'distance'],
      ['number', '5 mm'],
      ['comment', '# up'],
    ]);
  });

  it('puts an error of the text at its line', () => {
    expect(textProblems(PROGRAM)).toEqual([]);
    expect(textProblems(PROGRAM.replace('(w, 10)', '(ww, 10)'))[0]).toMatchObject({ line: 3, severity: 'error' });
  });

  it('puts a step that did not build at its line', () => {
    const doc = compileProgram(PROGRAM).document;
    const problems = buildProblems(PROGRAM, doc, { s: { state: 'ok' }, plate: { state: 'error', code: 'X', message: 'it is too thin' } });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ line: 5, severity: 'error', message: expect.stringContaining('it is too thin') });
  });
});
