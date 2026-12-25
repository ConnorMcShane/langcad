import { describe, expect, it } from 'vitest';
import { evaluateQuantity, evaluateSource } from '../src/expr/evaluate';
import { beltsOf, compileProgram, nameRepeats, OPS, reconcile, tidyProgram } from '../src/lang';

const diags = (body: string) => compileProgram(`model("A")\n${body}\n`).diagnostics;
const DISC = 'd = sketch(on: XY) { c = circle(center: (0, 0), diameter: 20) }\ndisc = extrude(d, distance: 5 mm)\n';
const TAB = `${DISC}tab_s = sketch(on: XY) { r = rect(center: (10, 0), size: (6, 4)) }\ntab = extrude(tab_s, distance: 5 mm, join: disc)\n`;

describe('messages that say what to write', () => {
  it('a name used again gets a free one, and hears that the body keeps its name', () => {
    const [first] = diags(`${TAB}disc = circular_pattern(tab, about: Z, count: 4)`);
    expect(first).toMatchObject({ code: 'DUPLICATE_NAME', hint: expect.stringContaining('write disc_2 = ...') });
    expect(first!.hint).toContain("the body is still 'disc'");
  });

  it('an angle taken from a tangent gets the plain number', () => {
    expect(diags('param a = 20 deg\nparam inv = tan(a) - a')[0]).toMatchObject({ code: 'UNIT_MISMATCH', hint: expect.stringContaining('a / 1 rad') });
    expect(diags('param a = 20 deg\nparam inv = tan(a) - a / 1 rad')).toEqual([]);
    expect(diags('param w = 20 mm\nparam x = w + 3')[0]!.hint).toContain('3 mm');
  });

  it('moving a joined shape warns that the whole body goes along; moving a body does not', () => {
    expect(diags(`${TAB}up = move(tab, by: (0, 0, 5 mm))`)[0]).toMatchObject({ code: 'MOVES_WHOLE_BODY', severity: 'warning' });
    expect(diags(`${TAB}up = move(disc, by: (0, 0, 5 mm))`)).toEqual([]);
    expect(diags(`${TAB}up = move(tab, by: (0, 0, 5 mm), copy: true)`)).toEqual([]);
  });

  it('an arc that starts back along the side before it is told the other turn', () => {
    const way = (turn: string) => diags(`s = sketch(on: XZ) { way = path((0, 0), (0, 40), arc(to: (40, 80), center: (40, 40), turn: ${turn}), (70, 80), closed: false) }`);
    expect(way('ccw')[0]).toMatchObject({ code: 'ARC_TURNS_BACK', hint: expect.stringContaining('turn: cw') });
    expect(way('cw')).toEqual([]);
  });
});

describe('a name that is set again', () => {
  const twice = (body: string) => nameRepeats(`model("A")\n${body}\n`);

  it('becomes a name of its own when the step changes that body', () => {
    const r = twice(`${TAB}disc = circular_pattern(tab, about: Z, count: 4)\nhole_s = sketch(on: disc.top) { c = circle(center: (0, 0), diameter: 6) }\ndisc = extrude(hole_s, distance: 5 mm, cut: disc) # disc again\nfoot = edges(disc, parallel: Z)\ndisc = chamfer(edges(disc.top), distance: 0.5 mm)`);
    expect(r.renamed.map((x) => x.to)).toEqual(['disc_2', 'disc_3', 'disc_4']);
    expect(r.source).toContain('disc_3 = extrude(hole_s, distance: 5 mm, cut: disc) # disc again');
    expect(compileProgram(r.source).diagnostics).toEqual([]);
  });

  it('stays an error for a second version, another thing or a copy', () => {
    expect(twice(`${TAB}tab = extrude(tab_s, distance: 8 mm, join: disc)`).renamed).toEqual([]);
    expect(twice(`${DISC}disc = extrude(d, distance: 8 mm)`).renamed).toEqual([]);
    expect(twice(`${DISC}disc = move(disc, by: (30 mm, 0, 0), copy: true)`).renamed).toEqual([]);
    expect(twice(`${DISC}e = sketch(on: XY) { c = circle(center: (30, 0), diameter: 9) }\npin = extrude(e, distance: 5 mm)\ndisc = union(disc, pin, keep: true)`).renamed).toEqual([{ from: 'disc', to: 'disc_2', param: false }]);
    expect(twice(`param soft = 1 mm\n${DISC}soft = chamfer(edges(disc.top), distance: soft)`).renamed).toEqual([{ from: 'soft', to: 'soft_2', param: true }]);
    expect(twice(TAB).source).toBe(`model("A")\n${TAB}\n`);
  });
});

describe('arch: flat at one end and round at the other', () => {
  const at = (foot: string, center: string) => {
    const c = compileProgram(`model("A")\nparam w = 40 mm\ns = sketch(on: XZ) { ear = arch(foot: ${foot}, center: ${center}, width: w) }\np = extrude(s, distance: 5 mm)\nsoft = chamfer(edge(p.top, p.side(ear_round)), distance: 1 mm)`);
    const s = c.document.features.find((f) => f.id === 's');
    const point = (id: string) => (s?.kind === 'sketch' ? s.entities.flatMap((e) => (e.id === id && e.kind === 'point' ? [[e.x, e.y]] : []))[0] : undefined);
    return { errors: c.diagnostics.map((d) => d.code), corners: ['ear_p1', 'ear_p2', 'ear_p3', 'ear_p4'].map(point) };
  };
  it('goes up, down, right and left, always round the same way', () => {
    expect(at('(0, 10)', '(0, 55)')).toEqual({ errors: [], corners: [[-20, 10], [20, 10], [20, 55], [-20, 55]] });
    expect(at('(0, 0)', '(0, -30)')).toEqual({ errors: [], corners: [[20, 0], [-20, 0], [-20, -30], [20, -30]] });
    expect(at('(0, 0)', '(30, 0)')).toEqual({ errors: [], corners: [[0, 20], [0, -20], [30, -20], [30, 20]] });
    expect(at('(0, 0)', '(-30, 0)')).toEqual({ errors: [], corners: [[0, -20], [0, 20], [-30, 20], [-30, -20]] });
  });
  it('says what is wrong with a slanted one', () => {
    expect(at('(0, 0)', '(10, 30)').errors).toEqual(['BAD_SIZE']);
    expect(at('(0, 0)', '(0, 0)').errors).toEqual(['BAD_SIZE']);
  });
});

describe('hull: the outline round circles', () => {
  const make = (shape: string, params = '') => compileProgram(`model("A")\n${params}s = sketch(on: XY) { arm = ${shape} }\np = extrude(s, distance: 5 mm)`);
  type Curve = { readonly kind: string; readonly centre?: readonly [number, number]; readonly from: readonly [number, number]; readonly to: readonly [number, number] };
  const parts = (c: ReturnType<typeof compileProgram>): Curve[] => {
    const s = c.document.features.find((f) => f.id === 's');
    const all = s?.kind === 'sketch' ? s.entities : [];
    const at = (id: string): readonly [number, number] => all.flatMap((e) => (e.id === id && e.kind === 'point' ? [[e.x, e.y] as const] : []))[0]!;
    return all.flatMap((e) => (e.kind === 'line' ? [{ kind: 'line', from: at(e.start), to: at(e.end) }] : e.kind === 'arc' ? [{ kind: 'arc', centre: at(e.center), from: at(e.start), to: at(e.end) }] : []));
  };
  const far = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);

  it('two circles: two sides that touch both, and two round ends', () => {
    const c = make('hull(circle(center: (0, 0), diameter: 60), circle(center: (100, 0), diameter: 20))');
    expect(c.diagnostics).toEqual([]);
    const [low, , high] = parts(c);
    expect(parts(c).map((x) => x.kind)).toEqual(['line', 'arc', 'line', 'arc']);
    // sin of the lean is (30 - 10) / 100, so the side starts at (6, -30 * cos) and ends at (102, -10 * cos).
    expect(low!.from[0]).toBeCloseTo(6);
    expect(low!.from[1]).toBeCloseTo(-30 * Math.sqrt(0.96));
    expect(low!.to[0]).toBeCloseTo(102);
    expect(high!.from[1]).toBeCloseTo(10 * Math.sqrt(0.96));
  });

  it('three circles, a small one inside, and three in one line', () => {
    const three = 'circle(center: (0, 0), diameter: 20), circle(center: (60, 0), diameter: 20), circle(center: (30, 50), diameter: 30)';
    expect(parts(make(`hull(${three})`)).map((x) => x.kind)).toEqual(['line', 'arc', 'line', 'arc', 'line', 'arc']);
    expect(parts(make(`hull(${three}, circle(center: (30, 20), diameter: 5))`))).toEqual(parts(make(`hull(${three})`)));
    expect(parts(make('hull(circle(center: (0, 0), diameter: 20), circle(center: (30, 0), diameter: 20), circle(center: (60, 0), diameter: 20))'))).toHaveLength(4);
    expect(parts(make('hull(circle(center: (0, 0), diameter: 10), circle(center: (30, 0), diameter: 30), circle(center: (60, 0), diameter: 10))'))).toHaveLength(8);
  });

  it('a waist: arcs that touch both circles, and the width asked for at the narrowest place', () => {
    for (const [x, y] of [[130, 0], [0, 90], [70, -60]] as const) {
      const c = make(`hull(circle(center: (0, 0), diameter: 60), circle(center: (${x}, ${y}), diameter: 40), waist: 26)`);
      expect(c.diagnostics).toEqual([]);
      const all = parts(c);
      expect(all.map((p) => p.kind)).toEqual(['arc', 'arc', 'arc', 'arc']);
      for (const side of [all[0]!, all[2]!]) {
        const r = far(side.centre!, side.from);
        expect(far(side.centre!, side.to)).toBeCloseTo(r);
        expect(far(side.centre!, [0, 0])).toBeCloseTo(r + 30);
        expect(far(side.centre!, [x, y])).toBeCloseTo(r + 20);
        expect(Math.abs(side.centre![0] * y - side.centre![1] * x) / Math.hypot(x, y) - r).toBeCloseTo(13);
      }
    }
  });

  it('its formulas give the same places as its numbers', () => {
    for (const waist of ['', ', waist: big / 3']) {
      const c = make(`hull(circle(center: (0, 0), diameter: big), circle(center: (reach, reach / 4), radius: 15)${waist})`, 'param big = 60 mm\nparam reach = 120 mm\n');
      expect(c.diagnostics).toEqual([]);
      const s = c.document.features.find((f) => f.id === 's')!;
      if (s.kind !== 'sketch') throw new Error('no sketch');
      const mm = evaluateQuantity('1 mm', new Map());
      const env = new Map(c.document.parameters.map((p) => [p.name, evaluateSource(p.expr, new Map())] as const));
      const pinned = s.constraints.flatMap(({ constraint: k }) => (k.kind === 'fixed' && k.at ? [k] : []));
      expect(pinned.length).toBeGreaterThan(5);
      for (const k of pinned) {
        const p = s.entities.find((e) => e.id === k.point.entity)!;
        if (p.kind !== 'point') throw new Error('not a point');
        expect(evaluateQuantity(k.at!.x.expr, env).value / mm.value).toBeCloseTo(p.x);
        expect(evaluateQuantity(k.at!.y.expr, env).value / mm.value).toBeCloseTo(p.y);
      }
    }
  });

  it('says what is wrong', () => {
    const first = (shape: string) => make(shape).diagnostics[0]!;
    expect(first('hull(circle(center: (0, 0), diameter: 60))').message).toContain('two or more circles');
    expect(first('hull(circle(center: (0, 0), diameter: 60), circle(center: (5, 0), diameter: 20))').message).toContain('holds all the others');
    expect(first('hull(circle(center: (0, 0), diameter: 60), circle(center: (100, 0), diameter: 20), waist: 25)').message).toContain('not narrower than both');
    expect(first('hull(circle(center: (0, 0), diameter: 60), circle(center: (50, 0), diameter: 60), waist: 5)').message).toContain('too near');
    expect(first('hull(rect(center: (0, 0), size: (10, 10)), circle(center: (62, 0), diameter: 60))').code).toBe('EXPECTED_SHAPE');
  });
});

describe('gear: a wheel with real teeth', () => {
  const PAIR = 'model("A")\nparam size = 2 mm\na = sketch(on: XY) { pinion = gear(center: (0, 0), teeth: 12, module: size) }\nsmall = extrude(a, distance: 5 mm)\nb = sketch(on: XY) { wheel = gear(teeth: 24, meets: a.pinion, toward: 90 deg) }\nlarge = extrude(b, distance: 5 mm)\n';
  const middle = (c: ReturnType<typeof compileProgram>) => c.document.features.flatMap((f) => (f.kind === 'sketch' && f.id === 'b' ? f.entities.flatMap((e) => (e.id === 'wheel_c' && e.kind === 'point' ? [[e.x, e.y]] : [])) : []))[0]!;
  it('the second gear takes its size and place from the first, also through the step made of it', () => {
    const c = compileProgram(PAIR);
    expect(c.diagnostics).toEqual([]);
    expect(middle(c)[0]).toBeCloseTo(0);
    expect(middle(c)[1]).toBeCloseTo(36);
    expect(middle(compileProgram(PAIR.replace('a.pinion', 'small')))[1]).toBeCloseTo(36);
  });
  it('follows a param that the app changes, and the text keeps its short form', () => {
    const { document: doc } = compileProgram(PAIR);
    const next = { ...doc, parameters: doc.parameters.map((p) => ({ ...p, expr: '3 mm' })) };
    const text = reconcile(PAIR, next);
    expect(text).toBe(PAIR.replace('size = 2 mm', 'size = 3 mm'));
    expect(middle(compileProgram(text))[1]).toBeCloseTo(54);
  });
  it('says what is wrong', () => {
    expect(diags('s = sketch(on: XY) { g = gear(center: (0, 0), teeth: 12) }')[0]).toMatchObject({ code: 'MISSING_SETTING', message: expect.stringContaining('module') });
    expect(diags('s = sketch(on: XY) { g = gear(teeth: 12, module: 2 mm) }')[0]).toMatchObject({ code: 'MISSING_SETTING', message: expect.stringContaining('meets') });
    expect(compileProgram(PAIR.replace('meets: a.pinion', 'module: 3 mm, meets: a.pinion')).diagnostics[0]!.message).toContain('modules are 3 mm and 2 mm');
    expect(compileProgram(PAIR.replace('meets: a.pinion', 'meets: a.pinion, start: 5 deg')).diagnostics[0]!.message).toContain('start belongs to center');
    expect(compileProgram(PAIR.replace('meets: a.pinion', 'meets: a.pinon')).diagnostics[0]!.hint).toContain('a.pinion');
  });
});

describe('rack: a straight bar with teeth', () => {
  const BAR = 'model("A")\nparam size = 2 mm\na = sketch(on: XY) { pinion = gear(center: (0, 0), teeth: 12, module: size) }\nsmall = extrude(a, distance: 5 mm)\nb = sketch(on: XY) { bar = rack(teeth: 10, meets: a.pinion, toward: -90 deg) }\nbar = extrude(b, distance: 5 mm)\ndrive = gears(small, bar)\n';
  it('is a joint with its gear, and grows with it when the app changes a param', () => {
    const c = compileProgram(BAR);
    expect(c.diagnostics).toEqual([]);
    expect(c.joints).toMatchObject([{ kind: 'gears', body: 'bar', by: 'small', ratio: 12 }]);
    const text = reconcile(BAR, { ...c.document, parameters: c.document.parameters.map((p) => ({ ...p, expr: '3 mm' })) });
    expect(text).toBe(BAR.replace('size = 2 mm', 'size = 3 mm'));
    expect(compileProgram(text).joints).toMatchObject([{ ratio: 18 }]);
  });
  it('says what is wrong', () => {
    expect(compileProgram(BAR.replace('small, bar', 'bar, small')).diagnostics[0]!.hint).toContain('gears(pinion, bar)');
    expect(compileProgram(BAR.replace('meets: a.pinion, ', '')).diagnostics[0]!.message).toContain('meets');
    expect(compileProgram(BAR.replace('drive = gears(small, bar)', 'up = move(bar, by: (0, 0, 5 mm))\ndrive = gears(small, bar)')).diagnostics[0]!).toMatchObject({ code: 'GEAR_MOVED' });
  });
});

describe('worm and wheel', () => {
  const DRIVE = 'model("A")\nparam tooth = 1.5 mm\nw_plane = plane(YZ, offset: -20 mm)\na = sketch(on: w_plane) { s = worm(center: (0, 20), module: tooth) }\nscrew = extrude(a, distance: 40 mm)\ng_plane = plane(XY, offset: 15 mm)\nb = sketch(on: g_plane) { w = gear(teeth: 30, meets: a.s) }\nwheel = extrude(b, distance: 10 mm)\ndrive = gears(screw, wheel)\n';
  const first = (text: string) => compileProgram(text).diagnostics[0]!;
  const middle = (text: string) => {
    const f = compileProgram(text).document.features.find((x) => x.id === 'b');
    const p = f?.kind === 'sketch' ? f.entities.find((e) => e.id === 'w_c') : undefined;
    return p?.kind === 'point' ? [Number(p.x.toFixed(6)) + 0, Number(p.y.toFixed(6)) + 0] : undefined;
  };
  it('the wheel lies beside the middle of its worm, on the side that is asked, and turns by one tooth for a turn', () => {
    const c = compileProgram(DRIVE);
    expect(c.diagnostics).toEqual([]);
    expect(c.joints).toMatchObject([{ kind: 'gears', body: 'wheel', by: 'screw' }]);
    expect(Math.abs((c.joints[0] as { ratio: number }).ratio)).toBeCloseTo(1 / 30, 9);
    expect(middle(DRIVE)).toEqual([0, 30]);
    expect(middle(DRIVE.replace('meets: a.s', 'meets: a.s, toward: -90 deg'))).toEqual([0, -30]);
    expect(middle(DRIVE.replace('distance: 40 mm', 'distance: 60 mm'))).toEqual([10, 30]);
    expect(c.document.features.filter((f) => f.kind === 'extrude').map((f) => (f.kind === 'extrude' ? f.twist?.about : ''))).toEqual(['s_c', 'w_c']);
  });
  it('a change in the app keeps the twist, and writes only the size that changed', () => {
    const c = compileProgram(DRIVE);
    const text = reconcile(DRIVE, { ...c.document, features: c.document.features.map((f) => (f.id === 'wheel' && f.kind === 'extrude' ? { ...f, extent: { kind: 'blind', distance: { expr: '10.05 mm' } } } : f)) });
    expect(text).toBe(DRIVE.replace('distance: 10 mm', 'distance: 10.05 mm'));
  });
  it('says what is wrong', () => {
    expect(first(DRIVE.replace('distance: 10 mm', 'distance: 6 mm'))).toMatchObject({ severity: 'warning', code: 'WORM_OFF_CENTRE', hint: expect.stringContaining('distance 10 mm') });
    expect(first(DRIVE.replace('meets: a.s', 'meets: a.s, toward: 0 deg')).hint).toContain('90 deg or -90 deg');
    expect(first(DRIVE.replace('meets: a.s', 'meets: a.s, module: 2 mm')).hint).toContain('Leave module out');
    expect(first(DRIVE.replace('on: g_plane', 'on: w_plane')).message).toContain('right angle');
    expect(first(DRIVE.replace('screw = extrude(a, distance: 40 mm)\n', '')).hint).toContain('Extrude the sketch of the worm first');
    expect(first(DRIVE.replace('gears(screw, wheel)', 'gears(wheel, screw)')).hint).toContain('gears(screw, wheel)');
    expect(first(DRIVE.replace('meets: a.s', 'center: (0, 30), module: 1.5')).hint).toContain('meets: a.s');
    expect(first(DRIVE.replace('module: tooth)', 'module: tooth)\n  t = gear(center: (60, 0), teeth: 12, module: 2, helix: 10 deg)\n')).message).toContain('one extrude can turn only one');
  });
});

describe('pulley and belt', () => {
  const DRIVE = 'model("A")\nparam x0 = 10 mm\na = sketch(on: XY) { p = pulley(center: (x0, 5), teeth: 20) }\nsmall = extrude(a, distance: 7 mm)\nb = sketch(on: XY) {\n  q = pulley(teeth: 60, meets: a.p, belt: 200 mm, toward: 90 deg)\n  bore = circle(center: q, diameter: 8 mm)\n}\nlarge = extrude(b, distance: 7 mm)\nc = sketch(on: XY) { loop = belt(from: a.p, to: b.q) }\nband = extrude(c, distance: 6 mm)\ndrive = gears(small, large)\n';
  const first = (text: string) => compileProgram(text).diagnostics[0]!;
  it('the length of the belt puts the second pulley in its place, and both turn the same way', () => {
    const c = compileProgram(DRIVE);
    expect(c.diagnostics).toEqual([]);
    expect(c.joints).toMatchObject([{ kind: 'gears', body: 'large', by: 'small', ratio: -1 / 3 }]);
    expect(beltsOf(c.document)).toEqual(new Map([['band', { length: 200, width: '6 mm' }]]));
    const b = c.document.features.find((f) => f.id === 'b');
    const middle = b?.kind === 'sketch' ? b.entities.find((e) => e.id === 'q_c') : undefined;
    // 2 * 57.70 * cos + the two arcs = 200 mm.
    expect(middle).toMatchObject({ x: 10, y: expect.closeTo(5 + 58.6, 0) });
    const text = reconcile(DRIVE, { ...c.document, parameters: c.document.parameters.map((p) => ({ ...p, expr: '30 mm' })) });
    expect(text).toBe(DRIVE.replace('x0 = 10 mm', 'x0 = 30 mm'));
  });
  it('says what is wrong', () => {
    expect(first(DRIVE.replace('belt: 200 mm', 'belt: 201 mm'))).toMatchObject({ code: 'BAD_SIZE', hint: expect.stringContaining('belt: 20') });
    expect(first(DRIVE.replace('belt: 200 mm', 'belt: 100 mm')).message).toContain('too short');
    expect(first(DRIVE.replace('teeth: 60, meets', 'teeth: 60, center: (0, 0), meets')).hint).toContain('Leave center out');
    expect(first(DRIVE.replace(', belt: 200 mm', '')).hint).toContain('belt: 200 mm');
    expect(first(DRIVE.replace('meets: a.p, belt: 200 mm, toward: 90 deg', 'center: (70, 5)'))).toMatchObject({ severity: 'warning', code: 'BELT_LENGTH' });
    expect(first(DRIVE.replace('meets: a.p, belt: 200 mm, toward: 90 deg', 'center: (20, 5)')).message).toContain('apart');
    expect(first(DRIVE.replace('gears(small, large)', 'gears(small, band)')).code).toBe('NOT_A_GEAR');
    expect(first(DRIVE.replace('to: b.q', 'to: b.bore')).message).toContain('not a pulley');
  });
});

describe('joints between bodies', () => {
  it('no word of the language means two things', () => {
    expect(OPS.map((o) => o.name).filter((n, i, all) => all.indexOf(n) !== i)).toEqual([]);
  });
  const PARTS = 'model("A")\na = sketch(on: XY) { r = rect(center: (0, 0), size: (20, 20)) }\nbase = extrude(a, distance: 5 mm)\nhigh = plane(XY, offset: 6 mm)\nb = sketch(on: high) { r = rect(center: (0, 0), size: (20, 20)) }\nlid = extrude(b, distance: 5 mm)\n';
  const said = (more: string) => compileProgram(`${PARTS}${more}\n`).diagnostics.map((d) => [d.code, d.message] as const);
  it('are kept with their ranges, and make no step', () => {
    const c = compileProgram(`${PARTS}turn = hinge(lid, on: base, axis: X, at: (0, 10, 5), to: 90 deg)\n`);
    expect(c.diagnostics).toEqual([]);
    expect(c.document.features).toHaveLength(5);
    expect(c.joints).toMatchObject([{ id: 'turn', kind: 'hinge', body: 'lid', on: 'base', from: 0, to: Math.PI / 2, axis: { at: [0, 10, 5] } }]);
  });
  it('say what cannot be', () => {
    expect(said('t = hinge(lid, on: lid, axis: X)')[0]![0]).toBe('SAME_BODY');
    expect(said('t = hinge(lid, on: base, axis: X)\nu = slider(lid, along: X, to: 5 mm)')[0]![0]).toBe('TWO_JOINTS');
    expect(said('t = hinge(lid, on: base, axis: X)\nu = attach(base, to: lid)')[0]![0]).toBe('JOINT_CIRCLE');
    expect(said('t = gears(lid, base)')[0]![0]).toBe('NOT_A_GEAR');
    expect(said('t = slider(lid, along: X, to: -5 mm)')[0]![0]).toBe('BAD_SIZE');
    expect(said('lid = hinge(lid, axis: X)')[0]![0]).toBe('DUPLICATE_NAME');
  });
  it('stay in the text when a person edits, and only those of a deleted body go', () => {
    const text = `${PARTS}top_face = lid.top\nturn = hinge(lid, on: base, axis: X, to: 90 deg)\nslide = slider(base, along: X, to: 5 mm)\n`;
    const { document: doc } = compileProgram(text);
    const taller = reconcile(text, { ...doc, features: doc.features.map((f) => (f.id === 'base' && f.kind === 'extrude' && f.extent.kind === 'blind' ? { ...f, extent: { ...f.extent, distance: { expr: '4 mm' } } } : f)) } as typeof doc);
    expect(taller).toBe(text.replace('extrude(a, distance: 5 mm)', 'extrude(a, distance: 4 mm)'));
    const gone = reconcile(text, { ...doc, features: doc.features.filter((f) => f.id !== 'lid'), bodies: doc.bodies.filter((x) => x.id !== 'lid') });
    expect(gone).not.toContain('turn =');
    expect(gone).not.toContain('top_face');
    expect(gone).toContain('slide = slider(base, along: X, to: 5 mm)');
  });
});

it('a plane written inside a sketch gets a line of its own', () => {
  const t = tidyProgram('model("A")\nrib_sketch = sketch(on: plane(YZ, offset: 3 mm)) { o = circle(center: (0, 0), diameter: 3) }\nb = sketch(on: plane(XY, offset: 9 mm)) { o = circle(center: (0, 0), diameter: 3) }\n');
  expect(t.source).toContain('rib_plane = plane(YZ, offset: 3 mm)\nrib_sketch = sketch(on: rib_plane) {');
  expect(t.source).toContain('b_plane = plane(XY, offset: 9 mm)\nb = sketch(on: b_plane) {');
  expect(t.says).toHaveLength(2);
  expect(compileProgram(t.source).diagnostics).toEqual([]);
});
