// The engine with the real kernel and solver (ADR-019): a program becomes solids with the right sizes, a wrong one gets errors at
// their place, and the workbench a language model uses runs the whole loop.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compileProgram, languageSkill } from '@cad/document';
import { solvePinned, withoutPinnedCircles } from '../src/pinned-sketch';
import { buildProgram, CadWorkbench, claimsChange, designInstructions, drawSheet, formatReport, localTemperature, programInText, recipeFor, RECIPES, renderPng, trimTask } from '../src/index';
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
    // The robot of 130 bodies takes 25 s alone, and more beside other suites.
  }, 180_000);

  it('a sweep follows the edges of a body, and a helix starts on a round edge', async () => {
    const bead = await buildProgram(engine, `model("Tray")
base = sketch(on: XY) {
  r = rect(corner: (0, 0), size: (40, 30))
}
block = extrude(base, distance: 20 mm)
bead = sketch(on: YZ) {
  c = circle(center: (0, 20), radius: 2)
}
rim = sweep(bead, path: [edge(block.top, block.side(r_bottom)), edge(block.top, block.side(r_right))], corners: mitre, join: block)
`);
    expect(formatReport('', bead.report)).toContain('BUILT: every step built');
    // The bead is a 4 mm rod along 40 + 30 mm of edge. A quarter of it lies inside the block.
    expect(bead.report.bodies[0]!.volume).toBeGreaterThan(24000 + 0.7 * Math.PI * 4 * 70);
    expect(bead.report.bodies[0]!.volume).toBeLessThan(24000 + 0.8 * Math.PI * 4 * 72);
    const spring = await buildProgram(engine, `model("Spring")
base = sketch(on: XY) {
  c = circle(center: (0, 0), radius: 6)
}
shaft = extrude(base, distance: 30 mm)
coil = helix(edge: edge(shaft.top, shaft.side(c)), pitch: 4 mm, turns: 3)
wire = sketch(on: XZ) {
  c = circle(center: (6, 30), radius: 0.8)
}
spring = sweep(wire, path: coil)
`);
    expect(spring.report.ok).toBe(true);
    // Three turns of 6 mm radius and 4 mm pitch, of a 1.6 mm wire.
    const wire = 3 * Math.hypot(2 * Math.PI * 6, 4) * Math.PI * 0.8 * 0.8;
    expect(Math.abs(spring.report.bodies.find((b) => b.name === 'Spring')!.volume! / wire - 1)).toBeLessThan(0.02);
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
    expect(formatReport(PLATE, first.report)).toMatch(/plate\.top looks \+Z \(up\) at z = 6/);
    expect(formatReport(PLATE, first.report)).toMatch(/plate\.side\(outline_right\) looks \+X \(right\) at x = 20/);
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

describe('a cut all the way through', () => {
  // Two ears with the sketch plane in the gap between them.
  const fork = (more: string) => `model("P")\ns = sketch(on: XY) {\n  a = rect(center: (-20, 0), size: (10, 30))\n  b = rect(center: (20, 0), size: (10, 30))\n  c = rect(center: (0, 0), size: (30, 8))\n}\np = extrude(s, distance: 40 mm)\nh = sketch(on: YZ) {\n  hole = circle(center: (0, 30), diameter: 6 mm)\n}\nk = extrude(h, through: true, cut: p${more})\n`;
  const holes = async (more: string) => (await buildProgram(engine, fork(more))).report.bodies[0]!.volume!;
  it('goes both ways from a plane in the middle of the part, and flip keeps it to one side', async () => {
    const both = await holes('');
    const right = await holes(', flip: false');
    const left = await holes(', flip: true');
    expect(right).toBeCloseTo(left, 3);
    expect(right - both).toBeCloseTo(Math.PI * 9 * 25, 0);
  });
});

describe('a cut that misses', () => {
  const part = (at: string) => `model("P")\ns = sketch(on: XY) {\n  r = rect(center: (0, 0), size: (20, 10))\n}\nb = extrude(s, distance: 5 mm)\nt = sketch(on: XY) {\n  c = circle(center: ${at}, diameter: 4 mm)\n}\nk = extrude(t, distance: 5 mm, cut: b)\n`;
  it('is an error that says where the cut and the body are', async () => {
    const { report } = await buildProgram(engine, part('(40, 0)'));
    expect(report.ok).toBe(false);
    expect(report.diagnostics[0]).toMatchObject({ code: 'CUT_MISSES_BODY' });
    expect(report.diagnostics[0]!.message).toMatch(/x 38 to 42.*x -10 to 10/);
    expect((await buildProgram(engine, part('(4, 0)'))).report.ok).toBe(true);
  });

  it('names the broad faces when the sketch lies on a narrow side of an upright plate', async () => {
    const plate = (face: string) => `model("P")\ns = sketch(on: YZ) {\n  o = rect(center: (0, 20), size: (30, 40))\n}\nv = extrude(s, distance: 4 mm)\nt = sketch(on: ${face}) {\n  c = circle(center: (0, 25), diameter: 6 mm)\n}\nk = extrude(t, through: true, cut: v)\n`;
    const { report } = await buildProgram(engine, plate('v.side(o_top)'));
    expect(report.diagnostics[0]).toMatchObject({ code: 'CUT_MISSES_BODY' });
    expect(report.diagnostics[0]!.hint).toMatch(/v\.side\(o_top\), a narrow side of 'v' that looks up/);
    expect(report.diagnostics[0]!.hint).toMatch(/v\.(top|bottom) \(looks (left|right)\) and v\.(top|bottom) \(looks (left|right)\)/);
    expect((await buildProgram(engine, plate('v.top'))).report.ok).toBe(true);
    // On a broad face the place is wrong, not the face.
    const beside = await buildProgram(engine, plate('v.top').replace('(0, 25)', '(60, 25)'));
    expect(beside.report.diagnostics[0]!.hint ?? '').not.toMatch(/narrow/);
  });

  it('says that the hole is there already, and not to move the sketch', async () => {
    const { report } = await buildProgram(engine, 'model("P")\ns = sketch(on: XY) {\n  o = circle(center: (0, 0), diameter: 24 mm)\n  i = circle(center: (0, 0), diameter: 9 mm)\n}\nb = extrude(s, distance: 15 mm)\nt = sketch(on: b.top) {\n  c = circle(center: (0, 0), diameter: 9 mm)\n}\nk = extrude(t, through: true, cut: b)\n');
    expect(report.diagnostics[0]).toMatchObject({ code: 'CUT_MISSES_BODY' });
    expect(report.diagnostics[0]!.message).toMatch(/no material there.*not needed: remove it/);
  });

  it.each(['left', 'right', 'top', 'bottom'])('a slot sketched on the %s wall of a box goes through it, at the height it was drawn', async (side) => {
    const { report } = await buildProgram(engine, `model("P")\ns = sketch(on: XY) {\n  r = rect(center: (0, 0), size: (40, 40))\n}\nb = extrude(s, distance: 30 mm)\nw = sketch(on: b.side(r_${side})) {\n  c = circle(center: (5, 24), diameter: 6 mm)\n}\nk = extrude(w, distance: 4 mm, cut: b)\n`);
    expect(report.ok).toBe(true);
    expect(report.bodies[0]!.round[0]!.at[0]![2]).toBeCloseTo(24, 6);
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

  it('makes the edits that fit, and says which one did not', async () => {
    const bench = open('model("P")\nt = 4 mm\ns = sketch(on: XY) {\n  r = rect(center: (0, 0), size: (20, 10))\n}\nb = extrude(s, distance: t)\n');
    const a = await bench.run('edit_model', { edits: [{ find: 't', replace: 't = 7 mm' }, { find: 'nowhere', replace: 'x' }, { find: 'same', replace: 'same' }] }, false);
    expect(textOf(a)).toMatch(/^Edit 2: the text to find is not in the program\. The other edits were made\./);
    expect(bench.lastGood).toContain('t = 7 mm');
  });

  it('takes whole words first, names the lines of a text found twice, and asks for a new program the second time', async () => {
    const bench = open('model("P")\ns = sketch(on: XY) {\n  vh1 = point((0, 5))\n  h1 = point((0, 5))\n  r = rect(center: (0, 0), size: (20, 20))\n}\nb = extrude(s, distance: 4 mm)\n');
    await bench.run('edit_model', { edits: [{ find: 'h1 = point((0, 5))', replace: 'h1 = point((0, 6))' }] }, false);
    expect(bench.program).toContain('  vh1 = point((0, 5))\n  h1 = point((0, 6))');
    const twice = { edits: [{ find: 'point((0,', replace: 'point((1,' }] };
    const one = textOf(await bench.run('edit_model', twice, false));
    expect(one).toContain('occurs 2 times, on lines 3, 4');
    expect(one).not.toContain('write_model');
    expect(textOf(await bench.run('edit_model', twice, false))).toContain('write the whole corrected program with write_model');
  });

  it('ends a task whose edits change nothing again and again', async () => {
    const bench = open(PLATE);
    for (let i = 0; i < 4; i++) await bench.run('edit_model', { edits: [{ find: 'nowhere', replace: 'x' }] }, false);
    expect(bench.stopped).toMatch(/changed nothing/);
    expect(bench.draft).toBeNull();
  });

  it('a shortened task does not carry old edits in full', () => {
    const call = (id: string, find: string) => [
      { role: 'assistant', content: [{ type: 'tool_call', callId: id, name: 'edit_model', input: { edits: [{ find, replace: 'y' }] } }] },
      { role: 'tool', content: [{ type: 'tool_result', callId: id, content: [{ type: 'text', text: 'ok' }] }] },
    ];
    const short = JSON.stringify(trimTask([{ role: 'user', content: [] }, ...call('1', 'OLD EDIT'), ...call('2', 'NEW EDIT')], 1, 1));
    expect(short).not.toContain('OLD EDIT');
    expect(short).toContain('NEW EDIT');
  });

  it('ends a task at its build limit and when the same errors keep coming back', async () => {
    const limited = open('', 1);
    expect(textOf(await limited.run('write_model', { program: PLATE }, false))).toMatch(/last build/);
    expect((await limited.run('write_model', { program: PLATE }, false)).ok).toBe(false);
    const stuck = open();
    for (let i = 0; i < 4; i++) await stuck.run('write_model', { program: 'x = nothing()' }, false);
    expect(stuck.stopped).toMatch(/same errors/);
    // Two wrong versions that take turns are stuck as well, and the model is told so.
    const swing = open();
    const said: string[] = [];
    for (let i = 0; i < 8 && swing.stopped === null; i++) said.push(textOf(await swing.run('write_model', { program: i % 2 === 0 ? 'x = nothing()' : 'y = nowhere()' }, false)));
    expect(said[2]).toMatch(/exactly the program of build 1 again/);
    expect(swing.stopped).toMatch(/same errors/);
    expect(swing.sameMistakes).toBeGreaterThan(0);
    expect([localTemperature(0), localTemperature(1), localTemperature(9)]).toEqual([0, 0.7, 1]);
    expect(said.length).toBeLessThan(8);
  });

  it('answers a request for one entry of the language', async () => {
    const bench = open();
    expect(textOf(await bench.run('language_reference', { name: 'loft' }, false))).toMatch(/^.*loft/);
    expect(textOf(await bench.run('language_reference', { name: 'lofty' }, false))).toMatch(/has no 'lofty'/);
    expect(designInstructions().length).toBeLessThan(languageSkill().length / 1.8);
  });

  it('a model that keeps looking things up is told to go on, and stopped when it does not', async () => {
    const bench = open();
    expect(textOf(await bench.run('language_reference', { name: 'loft, sweep' }, false))).toMatch(/loft[\s\S]*sweep/);
    const again = await bench.run('language_reference', { name: 'loft' }, false);
    expect(again.ok).toBe(false);
    expect(textOf(again)).toContain('It is above');
    expect(bench.sameMistakes).toBeGreaterThan(0);
    for (const name of ['rect', 'circle', 'slot', 'path', 'hole', 'shell', 'rib', 'draft', 'mirror', 'chamfer', 'fillet', 'extrude', 'revolve']) await bench.run('language_reference', { name }, false);
    expect(bench.stopped).toMatch(/kept looking things up/);
    // After a build it may read again: the earlier answers are cut short by then.
    const other = open();
    await other.run('language_reference', { name: 'loft' }, false);
    await other.run('write_model', { program: 'x = nothing()' }, false);
    expect((await other.run('language_reference', { name: 'loft' }, false)).ok).toBe(true);
  });

  it('many bought parts do not use up the look-ups for the language and for printing, and what is left out is named', async () => {
    const bench = new CadWorkbench({ build: (x) => buildProgram(engine, x), source: () => '' });
    const parts = await bench.run('find_part', { name: 'raspberry pi 5, touch screen, microphone, fader, encoder, knob, cap, usb-c, rubber foot' }, false);
    expect(parts.ok).toBe(true);
    expect(textOf(parts)).not.toContain('Left out');
    expect((await bench.run('printing_guide', { name: 'fits, holes' }, false)).ok).toBe(true);
    const steps = await bench.run('language_reference', { name: 'part, insert, screw, place, plane, hole, extrude, rotate, attach, slider, hinge, shell, loft' }, false);
    expect(steps.ok).toBe(true);
    expect(textOf(steps)).toContain('Left out, as this was much at once: loft.');
  });

  it('what was looked up stays whole until the next build', () => {
    const step = (name: string, t: string) => [
      { role: 'assistant', content: [{ type: 'tool_call', callId: t, name, input: {} }] },
      { role: 'tool', content: [{ type: 'tool_result', callId: t, content: [{ type: 'text', text: t.repeat(500) }] }] },
    ];
    const task = [{ role: 'user', content: [] }, ...step('language_reference', 'aa'), ...step('recipe', 'bb'), ...step('language_reference', 'cc')];
    for (const t of ['aa', 'bb', 'cc']) expect(JSON.stringify(trimTask(task, 1, 1))).toContain(t.repeat(500));
    const later = JSON.stringify(trimTask([...task, ...step('write_model', 'dd')], 1, 1));
    expect(later).toContain('dd'.repeat(500));
    expect(later).not.toContain('aa'.repeat(500));
  });

  it('shortens a long task: one picture, and old programs are replaced by a note', () => {
    const result = (t: string) => ({ role: 'tool', content: [{ type: 'tool_result', callId: t, content: [{ type: 'text', text: t.repeat(600) }, { type: 'image', source: {} }] }] });
    const call = (p: string) => ({ role: 'assistant', content: [{ type: 'tool_call', callId: p, name: 'write_model', input: { program: p.repeat(600) } }] });
    const task = [{ role: 'user', content: [{ type: 'text', text: 'make it' }] }, call('a'), result('a'), call('b'), result('b'), call('c'), result('c')];
    const out = trimTask(task, 1, 1);
    // The request, and the newest build with its call. A placeholder for the older ones would be copied by a small model.
    expect(out).toHaveLength(3);
    expect(out[0]).toBe(task[0]);
    expect(JSON.stringify(out).match(/"image"/g)).toHaveLength(1);
    expect(JSON.stringify(out)).not.toContain('a'.repeat(600));
    expect(JSON.stringify(out)).toContain('c'.repeat(600));
  });

  it('says in one line each how the older builds ended', async () => {
    const bench = open();
    const task: { role: string; content: unknown[] }[] = [{ role: 'user', content: [{ type: 'text', text: 'Make a plate' }] }];
    for (const [k, program] of ['x = nothing()', PLATE.replace('6 mm)', '8 mm)'), PLATE].entries()) {
      const answer = await bench.run('write_model', { program }, false);
      task.push({ role: 'assistant', content: [{ type: 'tool_call', callId: `c${k}`, name: 'write_model', input: { program } }] }, { role: 'tool', content: [{ type: 'tool_result', callId: `c${k}`, content: answer.content }] });
    }
    const out = trimTask(task, 1, 1);
    expect(out).toHaveLength(3);
    const sent = textOf((out[2] as { content: { content: { type: string }[] }[] }).content[0]!);
    expect(sent).toMatch(/^Earlier in this task:\n- Build 1\. NOT BUILT: 1 error\. First error .*\n- Build 2\. BUILT/);
    expect(sent).toMatch(/Build 3 of/);
  });

  it('does not build the same program twice', async () => {
    const bench = open();
    await bench.run('write_model', { program: PLATE }, false);
    const again = await bench.run('write_model', { program: PLATE }, false);
    expect(textOf(again)).toMatch(/same program as before.*no errors/);
    expect(bench.buildCount).toBe(1);
    expect(bench.lastGood).toBe(PLATE);
    expect(bench.unfinished).toBeNull();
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

  it('a model may not finish as if a refused change had been made', async () => {
    const bench = new CadWorkbench({ build: (s) => buildProgram(engine, s), source: () => PLATE });
    await bench.run('edit_model', { edits: [{ find: 'height = 99 mm', replace: 'height = 12 mm' }] }, false);
    expect(bench.unfinished).toContain('was refused');
    expect(bench.refused).toBe(true);
    // Reading does not settle it. A change that is made does.
    await bench.run('read_model', {}, false);
    expect(bench.unfinished).toContain('was refused');
    await bench.run('edit_model', { edits: [{ find: 'distance: 6 mm', replace: 'distance: 12 mm' }] }, false);
    expect(bench.unfinished).toBeNull();
    // A later refusal counts too, though the part itself is good.
    await bench.run('edit_model', { edits: [{ find: 'nowhere', replace: 'x' }] }, false);
    expect(bench.unfinished).toContain('was refused');
    expect(bench.lastGood).toContain('distance: 12 mm');
  });

  it('a model that adds a motor which turns nothing is asked about it once', async () => {
    const mount = `${PLATE}\ndrive = motor("NEMA17", at: (0, 0, 60 mm), facing: Z)`;
    const bench = open();
    expect(bench.askOnce()).toBeNull();
    await bench.run('write_model', { program: mount }, false);
    expect(bench.unfinished).toBeNull();
    expect(bench.askOnce()).toMatch(/drive turns nothing.*hinge\(part, on: drive/);
    expect(bench.askOnce()).toBeNull();
    // A motor that was there before the task is not asked about, and nor is one that turns something.
    const later = new CadWorkbench({ build: (s) => buildProgram(engine, s), source: () => mount });
    await later.run('edit_model', { edits: [{ find: 'distance: 6 mm', replace: 'distance: 7 mm' }] }, false);
    expect(later.askOnce()).toBeNull();
    const turning = open();
    await turning.run('write_model', { program: `${mount}\nturn = hinge(plate, on: drive, axis: Z)` }, false);
    expect(turning.lastGood).not.toBeNull();
    expect(turning.askOnce()).toBeNull();
  });

  it('a change of which one edit did not fit is not finished either', async () => {
    const bench = new CadWorkbench({ build: (s) => buildProgram(engine, s), source: () => PLATE });
    await bench.run('edit_model', { edits: [{ find: 'distance: 6 mm', replace: 'distance: 12 mm' }, { find: 'nowhere', replace: 'x' }] }, false);
    expect(bench.unfinished).toContain('One edit of your last change did not fit');
    expect(bench.incomplete).toBe(true);
    await bench.run('edit_model', { edits: [{ find: 'distance: 12 mm', replace: 'distance: 14 mm' }] }, false);
    expect(bench.unfinished).toBeNull();
    expect(bench.incomplete).toBe(false);
  });

  it('knows a sentence that claims a change from one that does not', () => {
    for (const s of ['Done.', 'The hole is now 6 mm.', "I've widened the slot.", 'I have also added a rib.', 'The wall has been moved.', 'It is not round. I changed the hole.']) expect(claimsChange(s), s).toBe(true);
    for (const s of ['It is 20 mm wide.', 'The part was not changed.', "I haven't changed anything.", 'Shall I make the hole wider?', 'Nothing has been changed.', 'You can set the width in the list.']) expect(claimsChange(s), s).toBe(false);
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

describe('an edge that is not there', () => {
  it('says which faces really meet the ones that were named', async () => {
    const part = (face: string) => `model("P")\ns = sketch(on: XY) {\n  o = rect(center: (0, 0), size: (80, 50))\n}\nb = extrude(s, distance: 5 mm)\nw = sketch(on: b.top) {\n  o = rect(center: (0, 22.5), size: (80, 5))\n}\nv = extrude(w, distance: 55 mm, join: b)\nf = fillet(edge(b.top, ${face}), radius: 6 mm)\n`;
    const { report } = await buildProgram(engine, part('v.top'));
    expect(report.diagnostics[0]).toMatchObject({ code: 'REFERENCE', message: "step 'f' did not build: nothing matches edge(b.top, v.top)" });
    expect(report.diagnostics[0]!.hint).toMatch(/b\.top meets [^;]*v\.side\(o_bottom\)/);
    expect((await buildProgram(engine, part('v.side(o_bottom)'))).report.ok).toBe(true);
  });

  it('finds the one edge between two faces when a wall cut one of them in two, and does not choose between two edges', async () => {
    const part = (rest: string) => `model("P")\ns = sketch(on: XY) {\n  o = rect(center: (0, 0), size: (80, 50))\n}\nb = extrude(s, distance: 5 mm)\nw = sketch(on: XZ) {\n  o = rect(center: (0, 30), size: (80, 60))\n}\nv = extrude(w, distance: 5 mm, join: b)\n${rest}`;
    const good = await buildProgram(engine, part('f = fillet(edge(b.top, v.top), radius: 6 mm)\n'));
    expect(good.report.diagnostics).toEqual([]);
    expect(good.report.bodies[0]!.round[0]).toMatchObject({ diameter: 12, along: 'X' });
    expect(formatReport(part(''), good.report)).not.toContain('~');
    // The top of the base now meets its right side twice: in front of the wall and behind it.
    const two = await buildProgram(engine, part('f = fillet(edge(b.top, b.side(o_right)), radius: 1 mm)\n'));
    expect(two.report.ok).toBe(false);
    expect(two.report.diagnostics[0]!.message).toMatch(/edge\(b\.top, b\.side\(o_right\)\) matches 2, and one is needed/);
    // What the hint says to write builds, both ways.
    const hint = two.report.diagnostics[0]!.hint!;
    const [all, one] = [/edge\(.*?many: true\)/, /edge\(b\.top, b\.side\(o_right\), near: \([^)]*\)\)/].map((r) => r.exec(hint)![0]);
    const rounded = async (edge: string) => (await buildProgram(engine, part(`f = fillet(${edge}, radius: 1 mm)\n`))).report;
    const [both, single] = [await rounded(all!), await rounded(one!)];
    expect([both.ok, single.ok]).toEqual([true, true]);
    expect(both.bodies[0]!.volume).toBeLessThan(single.bodies[0]!.volume!);
  });
});

describe('faces named by the way they look', () => {
  const LOOKS = { front: '-Y', back: '+Y', left: '-X', right: '+X', up: '+Z', down: '-Z' } as const;
  it.each(['XY', 'XZ', 'YZ'].flatMap((p) => ['', ', flip: true', ', symmetric: true'].map((d) => [p, d] as const)))('are the right ones for an extrude from %s%s, and for one that stands on such a face', async (plane, direction) => {
    const base = `model("P")\ns = sketch(on: ${plane}) {\n  o = rect(center: (3, 4), size: (30, 20))\n}\nv = extrude(s, distance: 12 mm${direction})\n`;
    const more = Object.keys(LOOKS).map((w) => `t_${w} = sketch(on: v.${w}) {\n  o = rect(center: (3, 4), size: (4, 2))\n}\nk_${w} = extrude(t_${w}, distance: 3 mm)\nu_${w} = sketch(on: k_${w}.up) {\n  o = circle(center: (0, 0), diameter: 1 mm)\n}\n`).join('');
    const { compiled, report } = await buildProgram(engine, base + more);
    expect(compiled.diagnostics).toEqual([]);
    const looks = (sketch: string): string | undefined => {
      const f = compiled.document.features.find((x) => x.id === sketch);
      const m = f?.kind === 'sketch' && f.plane.kind === 'face' ? /^(.*)\/(cap|lat):(.*)$/.exec(f.plane.face.key) : null;
      const name = m && (m[2] === 'cap' ? `${m[1]}.${m[3]}` : `${m[1]}.side(${m[3]})`);
      return report.bodies.flatMap((b) => b.flat).find((x) => x.name === name)?.looks;
    };
    for (const [w, axis] of Object.entries(LOOKS)) {
      expect([w, looks(`t_${w}`)]).toEqual([w, axis]);
      expect([w, looks(`u_${w}`)]).toEqual([w, '+Z']);
    }
  });
});

describe('where things are, and what the program expects', () => {
  const bracket = (at: string, more = '') => `model("P")\ns = sketch(on: XY) {\n  o = rect(center: (0, 0), size: (40, 30))\n}\nb = extrude(s, distance: 4 mm)\nw = sketch(on: XZ) {\n  o = rect(center: (0, 10), size: (40, 20))\n}\nv = extrude(w, distance: 3 mm, flip: true, join: b)\nhs = sketch(on: b.up) {\n  p = point(${at})\n}\nh = hole(hs, diameter: 5 mm, through: true)\n${more}`;

  it('says in words that a wall does not stand at the edge', async () => {
    const { report } = await buildProgram(engine, bracket('(0, -10)'));
    const wall = report.places.find((p) => p.id === 'v')!;
    expect(wall.text).toMatch(/the whole way from left to right; 15 mm from the front edge and 12 mm from the back edge/);
    expect(formatReport('', report)).toMatch(/WHERE THINGS ARE[\s\S]*- h, drilled: .*centred left to right/);
  });

  it('names what stands in the way of a fillet that fails, with either form of edge', async () => {
    for (const edge of ['edge(b.up, v.front)', 'edge(b, b.up, v.front)']) {
      const { report } = await buildProgram(engine, bracket('(0, -5)', `f = fillet(${edge}, radius: 6 mm)\n`));
      expect(report.diagnostics[0]!.hint).toMatch(/nearest other thing is 'h', 2\.5 mm from this edge/);
    }
    expect((await buildProgram(engine, bracket('(0, -10)', 'f = fillet(edge(b, b.up, v.front), radius: 2 mm)\n'))).report.ok).toBe(true);
  });

  it('says to take the next edge too when an edge runs on into it with a slight bend, and the whole rim works', async () => {
    const bar = (step: string) => `model("H")\ns = sketch(on: XY) { r = rect(center: (0, 0), size: (25.8, 80)) }\narm = extrude(s, distance: 6 mm)\nh = sketch(on: XY) { c = circle(center: (0, 40), diameter: 26) }\nhead = extrude(h, distance: 6 mm, join: arm)\n${step}\n`;
    for (const step of ['e = fillet(edges(arm.top, kind: circle), radius: 0.3 mm)', 'e = chamfer(edges(arm.top, kind: circle), distance: 0.3 mm)']) {
      const { report } = await buildProgram(engine, bar(step));
      expect(report.diagnostics[0]!.message).toContain('Pick the next edge too, or the whole rim.');
      expect(report.diagnostics[0]!.hint ?? '').not.toContain('nearest other thing');
    }
    expect((await buildProgram(engine, bar('e = fillet(edges(arm.top), radius: 1 mm)'))).report.ok).toBe(true);
  });

  it('refuses a size or a move above 1 km, and says what the most is', async () => {
    const start = 'model("H")\ns = sketch(on: XY) { r = rect(center: (0, 0), size: (40, 30)) }\nb = extrude(s, distance: 10 mm)\n';
    for (const step of ['e = extrude(s, distance: 1e7 mm)', 'm = move(b, by: (1e7, 0, 0))', 'q = sketch(on: XY) { c = circle(center: (0, 0), diameter: 1e7) }\ne = extrude(q, distance: 5 mm)']) {
      const { report } = await buildProgram(engine, `${start}${step}\n`);
      expect(report.diagnostics.find((d) => d.severity === 'error')?.message, step).toContain('more than 1 km');
    }
  });

  it('compares the finished part with the expect lines', async () => {
    const good = await buildProgram(engine, bracket('(0, -10)', 'expect(size: (40, 30, 20))\nexpect(hole: 5 mm, at: (0, -10, 0))\n'));
    expect(good.report.diagnostics).toEqual([]);
    expect(good.report.expected).toEqual({ met: 2, of: 2 });
    const off = await buildProgram(engine, bracket('(0, -10)', 'expect(size: (40, 30, 25))\nexpect(hole: 5 mm, at: (0, -9, 0))\nexpect(hole: 6 mm, at: (0, -10, 0))\n'));
    expect(off.report.ok).toBe(true);
    expect(off.report.diagnostics.map((d) => d.message)).toEqual([
      'the part should be (40, 30, 25) mm, and it is (40, 30, 20) mm',
      'there should be a hole of 5 mm at (0, -9, 0), and the nearest one of that size is along Z at (0, -10, 2)',
      'there should be a hole of 6 mm at (0, -10, 0), and the one there is 5 mm',
    ]);
  });

  it('counts the first shape of a pattern with its copies', async () => {
    const { report } = await buildProgram(engine, 'model("P")\ns = sketch(on: XY) {\n  o = rect(center: (0, 0), size: (40, 20))\n}\nb = extrude(s, distance: 2 mm)\nt = sketch(on: XY) {\n  c = circle(center: (-8, 0), diameter: 2 mm)\n}\nc = extrude(t, distance: 2 mm, cut: b)\ncs = linear_pattern(c, along: X, count: 3, spacing: 8 mm)\n');
    expect(report.places.find((p) => p.id === 'cs')).toMatchObject({ what: 'copies, together with c', text: expect.stringMatching(/x -9 to 9.*centred left to right/) });
  });
});

describe('threads on a screw', () => {
  it('starts at the tip of the shank, whichever way the screw stands, and leaves the head whole', async () => {
    for (const [side, tip] of [['top', 20], ['bottom', -16]] as const) {
      const built = await buildProgram(engine, `model("Screw")
foot = sketch(on: XY) { hex = polygon(center: (0, 0), sides: 6, across: 10 mm) }
screw = extrude(foot, distance: 4 mm)
end = sketch(on: screw.${side}) { shank = circle(center: (0, 0), diameter: 6 mm) }
shank = extrude(end, distance: 16 mm, join: screw)
tip = thread(shank.side(shank), size: "M6", pitch: 1 mm, length: 12 mm)
`);
      expect(built.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      const line = built.result!.threads.get('tip')!;
      const z = line.points.map((p) => p[2]);
      expect(line.points[0]![2]).toBeCloseTo(tip, 2);
      expect(Math.max(...z) - Math.min(...z)).toBeCloseTo(12, 6);
      // It runs from the tip towards the head, and stops before it.
      expect(line.points.at(-1)![2]).toBeCloseTo(tip - Math.sign(tip) * 12, 2);
    }
  }, 60_000);
});

describe('recipes', () => {
  it.each(RECIPES.map((r) => [r.name, r] as const))('%s builds without a complaint', async (_name, r) => {
    const { report, compiled } = await buildProgram(engine, r.program);
    expect(report.diagnostics).toEqual([]);
    // A bought part is one solid at each of its places.
    const places = new Map(compiled.document.features.flatMap((f) => (f.kind === 'standardPart' ? [[f.id, f.places.length] as const] : [])));
    for (const b of report.bodies) expect(b.solids).toBe(places.get(b.id) ?? 1);
  }, 60_000);

  it('a model can look one up, and is told what there is', async () => {
    const bench = new CadWorkbench({ source: () => '', build: (s) => buildProgram(engine, s) });
    expect(textOf(await bench.run('recipe', { name: 'knob' }, false))).toContain('revolve(');
    expect((await bench.run('recipe', { name: 'spoon' }, false)).ok).toBe(false);
    expect(CadWorkbench.tools().find((t) => t.name === 'recipe')!.description).toContain('gear-wheel');
  });
});

describe('names on the pictures', () => {
  it('are written on the straight views only, and only where the face is seen', async () => {
    const built = await buildProgram(engine, PLATE);
    const meshes = [...built.meshes.values()];
    const names = built.report.bodies.flatMap((b) => b.flat);
    const same = (view: 'top' | 'iso') => Buffer.compare(Buffer.from(drawSheet(meshes, { views: [view], names })!.rgb), Buffer.from(drawSheet(meshes, { views: [view] })!.rgb)) === 0;
    expect(same('top')).toBe(false);
    expect(same('iso')).toBe(true);
  });
});

describe('mistakes a small model cannot see', () => {
  const BOX = `model("Box")
outer_sketch = sketch(on: XY) { outline = rect(center: (0, 0), size: (60, 40)) }
outer = extrude(outer_sketch, distance: 20 mm)
room_sketch = sketch(on: outer.top) { room = rect(center: (0, 0), size: (54, 34)) }
room = extrude(room_sketch, distance: 17 mm, cut: outer)
`;
  const build = (s: string) => buildProgram(engine, s);

  it('slots that run into each other get a warning that turns the row', async () => {
    const row = (count: string, spacing: string) => `${BOX}vent_sketch = sketch(on: outer.bottom) { vents = grid(slot(size: (24 mm, 3 mm)), center: (0, 0), count: ${count}, spacing: ${spacing}) }\nvents = extrude(vent_sketch, distance: 3 mm, cut: outer)\n`;
    const wrong = (await build(row('(3, 1)', '(6 mm, 0)'))).report.diagnostics.find((d) => d.code === 'COPIES_OVERLAP');
    expect(wrong?.hint).toContain('count: (1, 3), spacing: (0, 6 mm)');
    expect((await build(row('(1, 3)', '(0, 6 mm)'))).report.diagnostics).toEqual([]);
  });

  it('a sketch on the open end of a pocket is told which faces the pocket has', async () => {
    const { report } = await build(`${BOX}post_sketch = sketch(on: room.top) { post = circle(center: (0, 0), diameter: 6 mm) }\npost = extrude(post_sketch, distance: 5 mm, join: outer)\n`);
    expect(report.diagnostics[0]).toMatchObject({ code: 'FACE_LOST', hint: expect.stringContaining('room.bottom (looks up, at z = 3)') });
  });

  it('an edit of comments alone is not built, and keeps the text', async () => {
    const bench = new CadWorkbench({ source: () => BOX, build });
    await bench.run('edit_model', { edits: [{ find: '17 mm', replace: '16 mm' }] }, false);
    const answer = await bench.run('edit_model', { edits: [{ find: 'model("Box")', replace: 'model("Box")\n# a comment' }] }, false);
    expect(textOf(answer)).toContain('only comments or spaces');
    expect(bench.buildCount).toBe(1);
    expect(bench.refused).toBe(false);
    expect(bench.lastGood).toContain('# a comment');
  });
});

describe('a part in pieces, and versions that come back', () => {
  const TRAY = (z: string) => `model("Tray")
base = sketch(on: XY) { outline = rect(center: (0, 0), size: (60, 40)) }
tray = extrude(base, distance: 10 mm)
notch_sketch = sketch(on: XZ) { notch = rect(center: (0, ${z}), size: (8, 20)) }
notch = extrude(notch_sketch, through: true, symmetric: true, cut: tray)
mark_sketch = sketch(on: tray.top) { mark = circle(center: (20, 0), diameter: 4) }
mark = extrude(mark_sketch, distance: 2 mm, cut: tray)
`;
  it('names the step that split the body, and says when a version comes back', async () => {
    const bench = new CadWorkbench({ source: () => '', build: (s) => buildProgram(engine, s) });
    expect(textOf(await bench.run('write_model', { program: TRAY('5') }, false))).toContain("separate pieces that do not touch, since the step 'notch'");
    expect(textOf(await bench.run('write_model', { program: TRAY('15') }, false))).not.toContain('separate pieces');
    expect(textOf(await bench.run('write_model', { program: TRAY('5') }, false))).toContain('exactly the program of build 1 again');
    expect(bench.sameMistakes).toBe(1);
  });

  it('an arc with a wrong center is told a right one, and a plane inside a sketch where it goes', () => {
    const arc = compileProgram('model("A")\ns = sketch(on: XY) { o = path((0, 0), (10, 0), arc(to: (12, 2), center: (12, 2)), (0, 2)) }\n').diagnostics[0]!;
    expect(arc).toMatchObject({ code: 'BAD_ARC', hint: expect.stringContaining('at (10, 2) or (12, 0)') });
    expect(compileProgram('model("A")\ns = sketch(on: plane(XY, offset: 3 mm)) { o = circle(center: (0, 0), diameter: 3) }\n').diagnostics[0]!.code).toBe('PLANE_INSIDE');
  });
});

describe('a hole where an earlier cut took the material away', () => {
  const PLATE = (x: number) => `model("Plate")
base = sketch(on: XY) { outline = rect(center: (0, 0), size: (60, 40)) }
plate = extrude(base, distance: 5 mm)
window_sketch = sketch(on: XY) { window = circle(center: (0, 0), diameter: 30) }
window = extrude(window_sketch, distance: 5 mm, cut: plate)
spot = sketch(on: plate.top) { a = point((${x}, 0)) }
screw = hole(spot, diameter: 4 mm, through: true)
`;
  it('says that the spot is empty, and keeps the reach of the face for a point outside the body', async () => {
    const said = async (x: number) => (await buildProgram(engine, PLATE(x))).report.diagnostics.map((d) => d.message).join(' ');
    expect(await said(5)).toContain('an earlier cut took it away');
    expect(await said(50)).toContain('On this face the body reaches x -30 to 30');
    expect(await said(22)).toBe('');
  });
});

describe('a cut beside the body', () => {
  const PLATE = (y: number) => `model("Plate")
base = sketch(on: XY) { outline = rect(center: (0, 25), size: (80, 50)) }
plate = extrude(base, distance: 5 mm)
spots = sketch(on: plate.bottom) { a = circle(center: (0, ${y}), diameter: 6) }
holes = extrude(spots, through: true, cut: plate)
`;
  it('hears where the body is in the numbers of the sketch, and that y runs the other way on a face that looks down', async () => {
    const said = async (y: number) => (await buildProgram(engine, PLATE(y))).report.diagnostics.map((d) => d.message).join(' ');
    expect(await said(30)).toContain('the shape is at y 27 to 33 and the body at y -50 to 0, so y runs the other way here');
    expect(await said(-30)).toBe('');
    expect(await said(-70)).toContain('the shape is at y -73 to -67 and the body at y -50 to 0.');
  });
});

describe('names set again and pictures seen before', () => {
  const PROGRAM = `model("Disc")
s = sketch(on: XY) { c = circle(center: (0, 0), diameter: 30) }
disc = extrude(s, distance: 5 mm)
disc = chamfer(edges(disc.top), distance: 1 mm)
`;
  it('builds the program with a name of its own for the step, and refuses the same picture twice', async () => {
    const bench = new CadWorkbench({ source: () => '', build: (s) => buildProgram(engine, s) });
    const first = await bench.run('write_model', { program: PROGRAM }, true);
    expect(first.ok).toBe(true);
    expect(textOf(first)).toContain("that step is now called disc_2. The body is still 'disc'");
    expect((await bench.run('view_model', { section: 'Y=0' }, true)).ok).toBe(true);
    expect((await bench.run('view_model', { views: 'top' }, true)).ok).toBe(true);
    expect(textOf(await bench.run('view_model', { section: 'Y=0' }, true))).toContain('You have seen this picture');
    await bench.run('edit_model', { edits: [{ find: 'distance: 1 mm', replace: 'distance: 2 mm' }] }, true);
    expect((await bench.run('view_model', { section: 'Y=0' }, true)).ok).toBe(true);
  });
});

describe('a cut with some of its shapes beside the body', () => {
  const PLATE = (x: number) => `model("Plate")
base = sketch(on: XY) { outline = rect(center: (40, 25), size: (80, 50)) }
plate = extrude(base, distance: 5 mm)
spots = sketch(on: plate.top) { holes = grid(circle(diameter: 6), center: (${x}, 25), count: (2, 1), spacing: (50 mm, 0)) }
holes = extrude(spots, through: true, cut: plate)
`;
  it('says which hole is missing, and where the body is', async () => {
    const found = async (x: number) => (await buildProgram(engine, PLATE(x))).report.diagnostics;
    expect(await found(40)).toEqual([]);
    expect(await found(0)).toEqual([expect.objectContaining({ code: 'CUT_BESIDE_BODY', severity: 'warning', message: expect.stringContaining('1 of the 2 shapes of this cut is beside the body'), hint: expect.stringContaining('its middle is (40, 25)') })]);
    // Two shapes that trim the front and the back off: the finished body ends where they begin.
    const trimmed = PLATE(40).replace(/spots = [\s\S]*/, 'ends = sketch(on: XY) { a = rect(corner: (0, 0), size: (80, 6))\n b = rect(corner: (0, 44), size: (80, 6)) }\ntrim = extrude(ends, distance: 5 mm, cut: plate)\n');
    const cut = (await buildProgram(engine, trimmed)).report;
    expect(cut.diagnostics).toEqual([]);
    expect(cut.bodies[0]!.min[1]).toBeCloseTo(6);
    // A body that is moved after the cut lies elsewhere than its sketch, and its holes are right.
    expect((await buildProgram(engine, `${PLATE(40)}up = move(plate, by: (200, 0, 0))\n`)).report.diagnostics).toEqual([]);
    // One sketch for two plates: each has the hole that the other misses, and a hole that neither has is told once for each.
    const two = (x: number): string => `${PLATE(40).replace('through: true', 'distance: 5 mm')}
far = sketch(on: XY) { outline = rect(center: (140, 25), size: (80, 50)) }
other = extrude(far, distance: 5 mm)
both = sketch(on: plate.top) {
  a = circle(center: (40, 10), diameter: 5)
  b = circle(center: (140, 10), diameter: 5)
  c = circle(center: (${x}, 40), diameter: 5)
}
first = extrude(both, distance: 5 mm, cut: plate)
second = extrude(both, distance: 5 mm, cut: other)
`;
    expect(await buildProgram(engine, two(40)).then((b) => b.report.diagnostics)).toEqual([]);
    expect((await buildProgram(engine, two(300))).report.diagnostics.map((d) => d.message)).toEqual([1, 2].map(() => expect.stringContaining('1 of the 3 shapes')));
    // A hole at the edge does cut, as a notch does.
    expect(await found(25)).toEqual([]);
  });
});

describe('a front that leans', () => {
  const CONSOLE = (y: number) => `model("Console")
side = sketch(on: YZ) {
  base = line((-70, 0), (60, 0))
  back = line((60, 0), (60, 110))
  top = line((60, 110), (30, 110))
  slope = line((30, 110), (-70, 25))
  lip = line((-70, 25), (-70, 0))
}
housing = extrude(side, distance: 100 mm, symmetric: true)
front = sketch(on: housing.side(slope), x: X) {
  knob = circle(center: (30, 20), diameter: 7)
  fader = rect(center: (-10, ${y}), size: (40, 3))
}
openings = extrude(front, distance: 5 mm, cut: housing)
`;
  it('is in the report with its reach in the numbers of a sketch on it', async () => {
    const { report } = await buildProgram(engine, CONSOLE(0));
    expect(report.diagnostics).toEqual([]);
    const face = report.bodies[0]!.leaning!;
    expect(face.map((f) => f.name)).toEqual(['housing.side(slope)']);
    expect(face[0]!.x.map(Math.round)).toEqual([-50, 50]);
    expect(face[0]!.y[1] - face[0]!.y[0]).toBeCloseTo(Math.hypot(100, 85), 3);
    // A cut at the numbers it gives lands on the edge of the face, and one just past them is beside it.
    const [low, high] = face[0]!.y;
    expect((await buildProgram(engine, CONSOLE(high - 3))).report.diagnostics).toEqual([]);
    expect((await buildProgram(engine, CONSOLE(low + 3))).report.diagnostics).toEqual([]);
    for (const y of [low - 9, high + 9]) expect((await buildProgram(engine, CONSOLE(y))).report.diagnostics.map((d) => d.code)).toEqual(['CUT_BESIDE_BODY']);
  });

  it('two cuts that together take a whole layer away are both on the body', async () => {
    const { report } = await buildProgram(engine, `model("A")
s = sketch(on: XY) { o = rect(corner: (0, 0), size: (60, 20)) }
block = extrude(s, distance: 10 mm)
t = sketch(on: block.top) {
  a = rect(corner: (0, 0), size: (20, 20))
  b = rect(corner: (25, 0), size: (35, 20))
}
low = extrude(t, distance: 4 mm, cut: block)
`);
    expect(report.diagnostics).toEqual([]);
  });
});

describe('an arch on the real kernel', () => {
  it('has the volume of a rectangle and half a circle, whichever way it points', async () => {
    for (const center of ['(0, 30)', '(0, -30)', '(30, 0)', '(-30, 0)']) {
      const { report } = await buildProgram(engine, `model("Ear")\ns = sketch(on: XY) { ear = arch(foot: (0, 0), center: ${center}, width: 40 mm) }\nplate = extrude(s, distance: 10 mm)\n`);
      expect(report.diagnostics).toEqual([]);
      expect(report.bodies[0]!.volume).toBeCloseTo((40 * 30 + (Math.PI * 400) / 2) * 10, 0);
    }
  });
});

describe('a program is cleaned before the build', () => {
  it('builds, and the model hears what was changed', async () => {
    const bench = new CadWorkbench({ source: () => '', build: (s) => buildProgram(engine, s) });
    const a = await bench.run('write_model', { program: PLATE + 'soft = fillet(edges(plate.top, plate.side(outline_right)), radius: 1 mm)\n' }, false);
    expect(textOf(a)).toContain('Put right in your program before the build: edges(FACE, FACE) was read as edge(FACE, FACE)');
    expect(textOf(a)).toContain('BUILT: every step built');
    expect(bench.lastGood).toContain('fillet(edge(plate.top, plate.side(outline_right))');
  });
  it('an edge picked near a formula follows the param', async () => {
    const at = async (w: number) => (await buildProgram(engine, PLATE.replace('width = 40', `width = ${w}`) + 'soft = fillet(edges(plate, parallel: Z, near: (width / 2, 10, 3)), radius: 4 mm)\n')).report;
    for (const w of [40, 70]) {
      const r = await at(w);
      expect(r.diagnostics).toEqual([]);
      expect(r.bodies[0]!.round.find((x) => x.diameter === 8)!.at[0]![0]).toBeCloseTo(w / 2 - 4);
    }
  });
});

describe('the recipe for a request', () => {
  it('is chosen by the words of the request, the special thing first', () => {
    expect(recipeFor('A plate with a threaded hole for a knob')?.name).toBe('screw-thread');
    expect(recipeFor('a pulley for a cable')?.name).toBe('knob');
    expect(recipeFor('a base with room for the power cable')?.name).toBe('cable-in-a-groove');
    expect(recipeFor('a turntable with a belt drive and a NEMA 17')?.name).toBe('belt-drive');
    expect(recipeFor('a skateboard rack with four wheels')?.name).toBe('wheels-on-an-axle');
    expect(recipeFor('a phone holder for the car')?.name).not.toBe('wheels-on-an-axle');
    expect(recipeFor('a box for a belt')?.name).not.toBe('belt-drive');
    expect(recipeFor('a robot arm with three servos')?.name).toBe('motor-inside-an-arm');
    expect(recipeFor('A robot arm for my desk.\n\n- Four joints with gears.\n- Each has its own motor.')?.name).toBe('motor-inside-an-arm');
    expect(recipeFor('a small crane')?.name).toBe('robot-arm');
    expect(recipeFor('a mount for a stepper motor')?.name).toBe('motor-mount');
    expect(recipeFor('a warm lamp for the table')).toBeUndefined();
    expect(recipeFor('an open box without a lid')).toBeUndefined();
    expect(recipeFor('a plate with four holes')).toBeUndefined();
    expect(CadWorkbench.tools({ recipes: false }).map((t) => t.name)).not.toContain('recipe');
  });
});

describe('a join after a hole', () => {
  const VALVE = (steps: string) => `model("Valve")
foot = sketch(on: XY) { outline = circle(center: (0, 0), diameter: 50) }
tower = extrude(foot, distance: 60 mm)
side = sketch(on: YZ) { outside = circle(center: (0, 40), diameter: 28) }
${steps}
`;
  const BORE = 'mark = sketch(on: tower.top) { middle = point((0, 0)) }\nbore = hole(mark, diameter: 30 mm, through: true)';
  const ROUND = 'mark = sketch(on: tower.top) { c = circle(center: (0, 0), diameter: 30) }\nbore = extrude(mark, through: true, cut: tower)';
  const PORT = 'port = extrude(side, distance: 42 mm, join: tower)';
  const found = async (...steps: string[]) => (await buildProgram(engine, VALVE(steps.join('\n')))).report.diagnostics;
  it('says that it puts material back into the hole, and which step to move', async () => {
    const warning = expect.objectContaining({ code: 'HOLE_FILLED', severity: 'warning', message: "'port' puts material back into the hole 'bore' (diameter 30 mm), which was cut before it", hint: expect.stringContaining("above the step 'bore'") });
    expect(await found(BORE, PORT)).toEqual([warning]);
    expect(await found(ROUND, PORT)).toEqual([warning]);
  });
  it('says nothing when the hole stays open, or when it is a pocket with a post in it', async () => {
    expect(await found(PORT, BORE)).toEqual([]);
    expect(await found(PORT, ROUND)).toEqual([]);
    expect(await found(BORE, 'lug_sketch = sketch(on: XY) { outline = rect(center: (30, 0), size: (20, 10)) }\nlug = extrude(lug_sketch, distance: 8 mm, join: tower)')).toEqual([]);
    expect(await found('mark = sketch(on: tower.top) { c = circle(center: (0, 0), diameter: 30) }\npocket = extrude(mark, distance: 20 mm, cut: tower)\npost_mark = sketch(on: pocket.bottom) { c = circle(center: (0, 0), diameter: 8) }\npost = extrude(post_mark, distance: 15 mm, join: tower)')).toEqual([]);
  });
});

describe('going back to a version with a finding', () => {
  const VENTS = (row: string) => `model("Vents")
base = sketch(on: XY) { outline = rect(center: (0, 0), size: (60, 50)) }
plate = extrude(base, distance: 3 mm)
vent_sketch = sketch(on: plate.top) { vents = grid(slot(size: (30, 3)), center: (0, 0), ${row}) }
vents = extrude(vent_sketch, distance: 3 mm, cut: plate)
`;
  it('keeps the part that has none', async () => {
    const bench = new CadWorkbench({ source: () => '', build: (s) => buildProgram(engine, s) });
    const [wrong, right] = [VENTS('count: (5, 1), spacing: (7, 0)'), VENTS('count: (1, 5), spacing: (0, 7)')];
    expect(textOf(await bench.run('write_model', { program: wrong }, false))).toContain('COPIES_OVERLAP');
    expect((await bench.run('write_model', { program: right }, false)).ok).toBe(true);
    const back = await bench.run('write_model', { program: wrong }, false);
    expect(back.ok).toBe(false);
    expect(textOf(back)).toContain('This goes back to build 1, which had this finding: COPIES_OVERLAP');
    expect(bench.lastGood).toBe(right);
    // Another change is still free.
    expect((await bench.run('write_model', { program: right.replace('(60, 50)', '(70, 50)') }, false)).ok).toBe(true);
  });
});

describe('a sketch with every place stated', () => {
  const p = (id: string, x: number, y: number) => ({ id, kind: 'point' as const, x, y });
  const at = (entity: string) => ({ id: `k${entity}`, constraint: { kind: 'fixed' as const, point: { entity, point: 'self' as const } } });
  it('needs no solver', () => {
    const entities = [p('c', 0, 0), p('a', 5, 0), p('b', 0, 5), { id: 'r', kind: 'arc' as const, center: 'c', start: 'a', end: 'b' }, { id: 'o', kind: 'circle' as const, center: 'c', radius: 1 }];
    const constraints = [at('c'), at('a'), at('b'), { id: 'd', constraint: { kind: 'diameter' as const, entity: 'o', value: 4 } }];
    expect(solvePinned({ entities, constraints })).toMatchObject({ status: 'solved', dof: 0, radii: { r: 5, o: 2 } });
    // Anything that is open, said twice or impossible is for the solver.
    expect(solvePinned({ entities, constraints: constraints.slice(1) })).toBeNull();
    expect(solvePinned({ entities, constraints: constraints.slice(0, 3) })).toBeNull();
    expect(solvePinned({ entities, constraints: [...constraints, { id: 'x', constraint: { kind: 'fixed' as const, point: { entity: 'a', point: 'self' as const } } }] })).toBeNull();
    expect(solvePinned({ entities: entities.map((e) => (e.id === 'b' ? p('b', 0, 6) : e)), constraints })).toBeNull();
  });

  it('is left out of the solve of the rest, unless something else refers to it', () => {
    const entities = [p('c', 3, 4), { id: 'o', kind: 'circle' as const, center: 'c', radius: 1 }, p('a', 5, 0), p('b', 0, 5), { id: 'l', kind: 'line' as const, start: 'a', end: 'b' }];
    const constraints = [at('c'), { id: 'd', constraint: { kind: 'diameter' as const, entity: 'o', value: 4 } }, at('a')];
    const split = withoutPinnedCircles({ entities, constraints })!;
    expect(split.solved).toEqual({ points: { c: { x: 3, y: 4 } }, radii: { o: 2 }, mobility: { c: 0, o: 0 } });
    expect(split.rest.entities.map((e) => e.id)).toEqual(['a', 'b', 'l']);
    expect(split.rest.constraints).toEqual([at('a')]);
    const on = { id: 'on', constraint: { kind: 'pointOnCurve' as const, point: { entity: 'b', point: 'self' as const }, curve: 'o' } };
    expect(withoutPinnedCircles({ entities, constraints: [...constraints, on] })).toBeNull();
    expect(withoutPinnedCircles({ entities, constraints: constraints.slice(1) })).toBeNull();
  });

  it('says when a through hole goes on into another wall, and not when it goes through one', async () => {
    const shelf = `model("Shelf")
side = sketch(on: XZ) { o = path((0, 0), (40, 0), (40, 5), (5, 5), (5, 35), (40, 35), (40, 40), (0, 40)) }
shelf = extrude(side, distance: 30 mm, symmetric: true)
step = plane(XY, offset: 40)
spot = sketch(on: step) { p = point((25, 0)) }
`;
    const text = async (hole: string): Promise<string> => (await buildProgram(engine, `${shelf}h = hole(spot, diameter: 5 mm, ${hole}, body: shelf)\n`)).report.places.find((p) => p.id === 'h')!.text;
    expect(await text('through: true')).toContain('GOES THROUGH 2 WALLS with air between them: z 0 to 5, z 35 to 40. If only one was meant, give a depth instead of through');
    expect(await text('depth: 6 mm')).not.toContain('WALLS');
  });

  it('a plate with 400 holes builds, with a rectangle that is solved', async () => {
    const { report } = await buildProgram(engine, 'model("Sieve")\ns = sketch(on: XY) {\n  r = rect(center: (0, 0), size: (420, 420))\n  h = grid(circle(diameter: 6), center: (0, 0), count: (20, 20), spacing: (20, 20))\n}\nb = extrude(s, distance: 5)\n');
    expect(report.diagnostics).toEqual([]);
    expect(report.bodies[0]!.volume).toBeCloseTo((420 * 420 - 400 * Math.PI * 9) * 5, -1);
  });
});
