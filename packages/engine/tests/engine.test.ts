// The engine with the real kernel and solver (ADR-019): a program becomes solids with the right sizes, a wrong one gets errors at
// their place, and the workbench a language model uses runs the whole loop.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compileProgram, languageSkill } from '@cad/document';
import { buildProgram, CadWorkbench, designInstructions, formatReport, programInText, renderPng, trimTask } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

const examples = join(__dirname, '../examples');
let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const PLATE = `model("Plate")
param width = 40 mm
param hole = 5 mm
base = sketch(on: XY) {
  outline = rect(center: (0, 0), size: (width, 20))
}
plate = extrude(base, distance: 6 mm)
marks = sketch(on: plate.top) {
  c = circle(center: (0, 0), diameter: hole)
}
bore = extrude(marks, through: true, cut: plate)
`;
const isPng = (b: Uint8Array | null | undefined) => b !== null && b !== undefined && b[0] === 0x89 && b[1] === 0x50;
const textOf = (a: { content: readonly { type: string }[] }) => a.content.flatMap((p) => (p.type === 'text' ? [(p as unknown as { text: string }).text] : [])).join('\n');

describe('programs on the real kernel', () => {
  it.each(readdirSync(examples).filter((f) => f.endsWith('.cad')))('%s builds as one printable model', async (file) => {
    const built = await buildProgram(engine, readFileSync(join(examples, file), 'utf8'));
    expect(built.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(built.report.ok).toBe(true);
    for (const b of built.report.bodies) expect(b.volume).toBeGreaterThan(0);
  });

  it('the example in the language guide builds as it is written', async () => {
    const code = [...languageSkill().matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((m) => m[1]!).filter((c) => c.includes('model('));
    expect(code.length).toBeGreaterThan(0);
    for (const c of code) expect((await buildProgram(engine, c)).report.ok).toBe(true);
  });

  it('measures the part, and a changed parameter changes it', async () => {
    const first = await buildProgram(engine, PLATE);
    const volume = (w: number) => w * 20 * 6 - Math.PI * 2.5 ** 2 * 6;
    expect(first.report.bodies[0]?.volume).toBeCloseTo(volume(40), 1);
    const wider = await buildProgram(engine, PLATE.replace('40 mm', '60 mm'));
    expect(wider.report.bodies[0]?.volume).toBeCloseTo(volume(60), 1);
    expect(formatReport(PLATE, first.report)).toMatch(/40 x 20 x 6 mm/);
    expect(formatReport(PLATE, first.report)).toMatch(/volume 4\.68 cm3 \(98% of its box\)/);
    expect(formatReport(PLATE, first.report)).toMatch(/plate\.top looks \+Z at z = 6/);
    expect(formatReport(PLATE, first.report)).toMatch(/plate\.side\(outline_right\) looks \+X at x = 20/);
  });

  it('a hole on a face goes into the material, also in a thin floor under a tall wall', async () => {
    const source = `model("Rail")
profile = sketch(on: YZ) {
  outline = path((0, 0), (45, 0), (45, 4), (4, 4), (4, 30), (0, 30))
}
body = extrude(profile, distance: 70 mm)
spots = sketch(on: body.side(outline_3)) {
  a = point((20, 20))
}
holes = hole(spots, diameter: 4 mm, through: true)
rest = linear_pattern(holes, along: X, count: 2, spacing: 30 mm)
`;
    const { report } = await buildProgram(engine, source);
    expect(report.diagnostics).toEqual([]);
    expect(report.bodies[0]?.volume).toBeCloseTo((45 * 4 + 4 * 26) * 70 - 2 * Math.PI * 4 * 4, 1);
  });

  it('a hole beside the part says where the part lies on that face', async () => {
    const source = `${PLATE}spots = sketch(on: plate.side(outline_right)) {\n  a = point((30, 3))\n}\nbad = hole(spots, diameter: 2 mm, through: true)\nflipped = hole(spots, diameter: 2 mm, through: true, flip: true)\n`;
    const text = formatReport(source, (await buildProgram(engine, source)).report);
    expect(text).toMatch(/reaches x -10 to 10 and y 0 to 6 in the sketch, and the point is at \(30, 3\)/);
    expect(text).toMatch(/BODIES \(so far[^]*plate/);
  });

  it('a step the kernel cannot build is an error at its line, and the rest is still reported', async () => {
    const source = `${PLATE}soft = fillet(edges(plate.top), radius: 30 mm)\n`;
    const { report } = await buildProgram(engine, source);
    expect(report.ok).toBe(false);
    const text = formatReport(source, report);
    expect(text).toMatch(/line 12/);
    expect(text).toMatch(/so far, without the steps that failed/);
  });
});

describe('pictures', () => {
  it('draws the views and a cut as a PNG, and nothing for an empty model', async () => {
    const { meshes } = await buildProgram(engine, PLATE);
    expect(isPng(await renderPng([...meshes.values()]))).toBe(true);
    expect(isPng(await renderPng([...meshes.values()], { views: ['iso'], section: { axis: 'Y', at: 0 } }))).toBe(true);
    expect(await renderPng([])).toBeNull();
  });
});

describe('a program written in a reply', () => {
  it('is found in a fenced block or in tool input written out as JSON, and other text is not a program', () => {
    expect(programInText(`Plan first.\n\`\`\`cad\n# a part\n${PLATE}\`\`\`\nDone.`)).toBe(`# a part\n${PLATE}`);
    expect(programInText(`Plan.\n{\n  "program": ${JSON.stringify(PLATE)}\n}`)).toBe(PLATE);
    expect(programInText('Use model("X") on the first line.')).toBeNull();
    expect(programInText('```\nplate = extrude(base, distance: 6 mm)\n```')).toBeNull();
    expect(programInText('{"program": "model(\\"cut off')).toBeNull();
  });
});

describe('the workbench of a language model', () => {
  const open = (source = '', maxBuilds?: number) => new CadWorkbench({ build: (s) => buildProgram(engine, s), source: () => source, ...(maxBuilds ? { maxBuilds } : {}) });

  it('goes from a wrong program to a good one, with a picture, and keeps only the good one', async () => {
    const bench = open();
    const bad = await bench.run('write_model', { program: '```\n' + PLATE.replace('plate.top', 'plate.topp') + '```' }, true);
    expect(bad.ok).toBe(false);
    expect(textOf(bad)).toMatch(/plate\.topp/);
    expect(bench.lastGood).toBeNull();
    const good = await bench.run('edit_model', { edits: [{ find: 'plate.topp', replace: 'plate.top' }] }, true);
    expect(good.ok).toBe(true);
    expect(good.content.some((p) => p.type === 'image')).toBe(true);
    expect(compileProgram(bench.lastGood!).ok).toBe(true);
    expect(bench.buildCount).toBe(2);
  });

  it('reads an existing model, and an edit keeps everything it does not name', async () => {
    const source = `# keep me\n${PLATE}`;
    const bench = open(source);
    expect(textOf(await bench.run('read_model', {}, false))).toContain('# keep me');
    await bench.run('edit_model', { edits: [{ find: 'width = 40 mm', replace: 'width = 50 mm' }] }, false);
    expect(bench.lastGood).toBe(source.replace('40 mm', '50 mm'));
  });

  it('refuses an edit it cannot place, and changes nothing', async () => {
    const bench = open(PLATE);
    expect(textOf(await bench.run('edit_model', { edits: [{ find: 'nowhere', replace: 'x' }] }, false))).toMatch(/not in the program/);
    expect(textOf(await bench.run('edit_model', { edits: [{ find: 'mm', replace: 'cm' }] }, false))).toMatch(/occurs \d+ times/);
    expect(bench.draft).toBeNull();
    expect((await bench.run('launch_rocket', {}, false)).ok).toBe(false);
  });

  it('ends a task at its build limit and when the same errors keep coming back', async () => {
    const limited = open('', 1);
    expect(textOf(await limited.run('write_model', { program: PLATE }, false))).toMatch(/last build/);
    expect((await limited.run('write_model', { program: PLATE }, false)).ok).toBe(false);
    const stuck = open();
    for (let i = 0; i < 4; i++) await stuck.run('write_model', { program: 'x = nothing()' }, false);
    expect(stuck.stopped).toMatch(/same errors/);
  });

  it('answers a request for one entry of the language', async () => {
    const bench = open();
    expect(textOf(await bench.run('language_reference', { name: 'loft' }, false))).toMatch(/^.*loft/);
    expect(textOf(await bench.run('language_reference', { name: 'lofty' }, false))).toMatch(/has no 'lofty'/);
    expect(designInstructions({ brief: true }).length).toBeLessThan(designInstructions().length / 2);
  });

  it('shortens a long task: one picture, and old programs are replaced by a note', () => {
    const result = (t: string) => ({ role: 'tool', content: [{ type: 'tool_result', callId: t, content: [{ type: 'text', text: t.repeat(600) }, { type: 'image', source: {} }] }] });
    const call = (p: string) => ({ role: 'assistant', content: [{ type: 'tool_call', callId: p, name: 'write_model', input: { program: p.repeat(600) } }] });
    const task = [{ role: 'user', content: [{ type: 'text', text: 'make it' }] }, call('a'), result('a'), call('b'), result('b'), call('c'), result('c')];
    const out = trimTask(task, 1, 1);
    expect(out).toHaveLength(task.length);
    expect(out[0]).toBe(task[0]);
    expect(JSON.stringify(out).match(/"image"/g)).toHaveLength(1);
    expect(JSON.stringify(out)).not.toContain('a'.repeat(600));
    expect(JSON.stringify(out)).toContain('c'.repeat(600));
  });

  it('an edit can replace a whole step by its name, and never leaves half of an old block behind', async () => {
    const block = 'marks = sketch(on: plate.top) {\n  c = circle(center: (5, 0), diameter: hole)\n}';
    for (const find of ['marks', 'marks = sketch(on: plate.top)', 'marks = sketch(on: plate.top) {']) {
      const bench = new CadWorkbench({ build: (s) => buildProgram(engine, s), source: () => PLATE });
      expect((await bench.run('edit_model', { edits: [{ find, replace: block }] }, false)).ok).toBe(true);
      expect(bench.program).toBe(PLATE.replace('center: (0, 0), diameter', 'center: (5, 0), diameter'));
    }
    const bench = new CadWorkbench({ build: (s) => buildProgram(engine, s), source: () => PLATE });
    await bench.run('edit_model', { edits: [{ find: 'width', replace: 'param width = 50 mm' }, { find: 'marks = sketch(on: plate.top)', replace: 'marks = sketch(on: plate.bottom)' }] }, false);
    expect(bench.program).toBe(PLATE.replace('40 mm', '50 mm').replace('plate.top', 'plate.bottom'));
  });

  it('the program as it stands is always in the shortened task', async () => {
    const bench = new CadWorkbench({ build: (s) => buildProgram(engine, s), source: () => '' });
    type Part = { type: string; [k: string]: unknown };
    const task: { role: string; content: Part[] }[] = [{ role: 'user', content: [{ type: 'text', text: 'Make a plate' }] }];
    const call = async (name: string, input: Parameters<CadWorkbench['run']>[1]) => {
      const answer = await bench.run(name, input, true);
      task.push({ role: 'assistant', content: [{ type: 'tool_call', callId: name, name, input }] }, { role: 'tool', content: [{ type: 'tool_result', callId: name, content: answer.content }] });
    };
    await call('write_model', { program: PLATE });
    await call('edit_model', { edits: [{ find: 'distance: 6 mm', replace: 'distance: 7 mm' }] });
    await call('view_model', { views: 'top' });
    await call('language_reference', { name: 'hole' });
    const sent = trimTask(task, 1, 1).flatMap((m) => m.content).filter((p) => p.type === 'tool_result').map((p) => textOf(p as unknown as { content: { type: string }[] })).join('\n');
    expect(sent).toContain(PLATE.replace('6 mm)', '7 mm)').trimEnd());
  });
});
