// The compiler's steps: joints, and each kind of feature.

import { LENGTH } from '../expr';
import { partGroups, partNamed, searchParts } from '../data/part-library';
import { MOTORS, motorNamed, standardSizes, type ScrewHead, type StandardPartKind } from '../data/standard-parts';
import { FACINGS } from '../schema/kinds/standard-part';
import type { AxisRef, ExtrudeDirection, ExtrudeExtent, ExtrudeFeature, Feature, Id, PlaceFeature, ScalarInput, SketchFeature, SketchImportSource, SketchSeats, SweepPath } from '../schema/types';
import { OP_BY_NAME } from './catalog';
import { holds, type Joint, type JointAxis, type Rolls } from './joints';
import { SketchBuilder, fmt, type GearShape } from './sketch';
import { type SourceSpan, type Statement, type Value } from './syntax';
import { type Drawn, type MotorShaft, type StepBase, CompileFailure, type Bound } from './compile-types';
import { Places } from './compile-faces';

const REPEAT_IN_SKETCH = 'A pattern repeats steps that changed a body. To repeat a shape or a point, draw it repeated in the sketch: spots = ring(point(), center: (0, 0), diameter: 40 mm, count: 6), or grid(circle(diameter: 4 mm), center: (0, 0), count: (2, 2), spacing: (30 mm, 20 mm)).';

export abstract class Steps extends Places {
  // ---------- joints ----------

  /** What holds or drives a body, through all its joints. */
  protected restsOn(body: Id): Id[] {
    const j = this.joints.find((x) => x.body === body && holds(x));
    const g = this.joints.find((x) => x.body === body && x.kind === 'gears');
    return [...(j && 'on' in j && j.on !== undefined ? [j.on] : []), ...(g?.kind === 'gears' && !g.rack?.rolls && !g.ring ? [g.by] : [])];
  }

  /**
   * A gear on a carriage, and a rack that stands still where the carriage slides: the gear rolls along it. The rack is one piece with that
   * body, or attached to it, or both stand on the ground. Between the gear and that body there is one hinge and then one slider, and the rest
   * is fixed. Undefined when it is not built so.
   */
  private rollsOn(gear: Id, rack: Id): Rolls | undefined {
    const holder = (body: Id): Joint | undefined => this.joints.find((x) => x.body === body && holds(x));
    /** What a body is one with: the last one that it is attached to, or the ground. */
    const base = (body: Id, left = this.joints.length): Id | null => {
      const j = holder(body);
      return !j ? null : j.kind === 'fixed' && left > 0 ? base(j.on, left - 1) : body;
    };
    const seen = new Set<Id>();
    let [turns, carriage]: (Id | undefined)[] = [];
    let at: Id | undefined = gear;
    while (at !== undefined && carriage === undefined) {
      const j = holder(at);
      if (!j || seen.has(at) || (j.kind === 'hinge' && turns !== undefined) || (j.kind === 'slider' && turns === undefined)) return undefined;
      if (j.kind === 'hinge') turns = at;
      else if (j.kind === 'slider') carriage = at;
      seen.add(at);
      at = 'on' in j ? j.on : undefined;
    }
    if (turns === undefined || carriage === undefined || seen.has(rack)) return undefined;
    return base(rack) === (at === undefined ? null : base(at)) ? { turns, carriage } : undefined;
  }

  /**
   * After the last joint. A second hinge closes a loop, and a loop of fewer than three other joints cannot move. The hinge closest to what
   * stands still is the one that holds the part: a crank is held by the base and not by its rod, in whatever order the two are written.
   */
  protected closeLoops(): void {
    const free = (body: Id | undefined): Id[] => {
      const out: Id[] = [];
      const seen = new Set<Id>();
      for (let at = body; at !== undefined && !seen.has(at); ) {
        seen.add(at);
        const j: Joint | undefined = this.joints.find((x) => x.body === at && holds(x));
        if (j && j.kind !== 'fixed') out.push(j.id);
        at = j && 'on' in j ? j.on : undefined;
      }
      return out;
    };
    for (const [i, c] of this.joints.entries()) {
      if (c.kind !== 'closes') continue;
      const h = this.joints.findIndex((x) => x.body === c.body && holds(x));
      const own = this.joints[h]!;
      if (own.kind === 'hinge' && free(c.on).length < free(own.on).length) {
        this.joints[h] = { ...own, kind: 'closes' };
        this.joints[i] = { ...c, kind: 'hinge' };
      }
    }
    for (const c of this.joints) {
      if (c.kind !== 'rests' || free(c.body).length > 0) continue;
      this.guard(() => this.fail('RESTS_STILL', `'${c.body}' rests on '${c.on}', and has no joint of its own to be pushed along`, c.span, `Say how it can move, such as ${c.body}_slide = slider(${c.body}, on: frame, along: Z, to: 10 mm), or a hinge for a lever.`));
    }
    for (const c of this.joints.filter((x) => x.kind === 'closes')) {
      const [a, b] = [free(c.body), free('on' in c ? c.on : undefined)];
      const loop = [...a.filter((x) => !b.includes(x)), ...b.filter((x) => !a.includes(x))];
      if (loop.length > 2) continue;
      const other = this.joints.find((x) => x.body === c.body && holds(x))!;
      this.guard(() => this.fail('TWO_JOINTS', `'${c.body}' already moves by the joint '${other.id}', and with '${c.id}' too it could not move at all`, c.span, 'For a second movement, put a part between them. A second hinge is for a loop, such as a rod between a crank and a slide: the crank has a hinge on the base, the rod one on the crank and one on the slide, and the slide a slider on the base.'));
    }
  }

  protected joint(op: string, base: { readonly id: Id; readonly span: SourceSpan }, b: Bound): Joint {
    /** The joint that this body has already, when the two can close a loop. */
    let second: Joint | undefined;
    /** One body has one joint that holds it, and nothing may hold itself in a circle. */
    const free = (v: Value, on: readonly Id[], gear = false): Id => {
      const body = this.body(v);
      const other = this.joints.find((j) => j.body === body && (gear ? j.kind === 'gears' && !j.ring : holds(j)));
      if (other && !gear && (op === 'hinge' || other.kind === 'hinge')) second = other;
      else if (other) this.fail('TWO_JOINTS', `'${body}' already moves by the joint '${other.id}'`, v.span, 'One body has one joint. Put a part between them for a second movement.');
      if (on.includes(body)) this.fail('SAME_BODY', `'${body}' cannot be joined to itself`, v.span, 'These two names are one body. A joint needs two bodies: make the second one without join:.');
      const seen = new Set<Id>();
      for (const todo = [...on]; todo.length > 0; ) {
        const x = todo.pop()!;
        if (x === body) this.fail('JOINT_CIRCLE', `'${body}' would be held by itself`, v.span, op === 'gears' && this.drawnIn(v, 'racks') ? 'For a gear that rolls along a rack that stands still, three joints carry the gear: slider(carriage, on: the body with the rack, ...), attach(motor, to: carriage), and hinge(gear, on: motor).' : 'Say it the other way round, or leave out one of these joints.');
        if (!seen.has(x)) todo.push(...this.restsOn(x));
        seen.add(x);
      }
      return body;
    };
    if (op === 'gears') {
      const by = this.body(b.need('first'));
      const bar = this.drawnIn(b.need('second'), 'racks');
      const screw = this.drawnIn(b.need('first'), 'worms');
      if (screw) {
        const wheel = this.gearOf(b.need('second'));
        if (wheel.gear.worm?.name !== `${screw.sketchId}.${screw.name}`) this.fail('NOT_A_GEAR', 'this gear was not drawn for this worm, so their teeth do not fit', b.need('second').span, `Draw it with meets: ${screw.sketchId}.${screw.name}, and it gets its place and its teeth from the worm.`);
        return { ...base, kind: 'gears', body: free(b.need('second'), [by], true), by, ratio: (wheel.gear.worm.way * screw.shape.starts) / wheel.gear.teeth, axis: wheel.axis, byAxis: { kind: 'gear', sketchId: screw.sketchId, pointId: `${screw.name}_c` } };
      }
      if (this.drawnIn(b.need('second'), 'worms')) this.fail('NOT_A_GEAR', `'${this.body(b.need('second'))}' is a worm, and a wheel cannot turn its worm`, b.need('second').span, 'Name the worm first and the wheel second: gears(screw, wheel).');
      if (bar) {
        const gear = this.gearOf(b.need('first'));
        const rolls = this.rollsOn(by, this.body(b.need('second')));
        const body = rolls ? this.body(b.need('second')) : free(b.need('second'), [by], true);
        const held = rolls ? undefined : this.joints.find((x) => x.body === body && x.kind === 'fixed');
        if (held?.kind === 'fixed' && !this.joints.some((x) => x.body === held.on)) this.warn('RACK_HELD', `'${body}' is attached to '${held.on}', which stands still, so this gear cannot slide it`, base.span, `Leave out '${held.id}', and the gear slides the rack. Or let the gear roll along the rack: its motor or axle on a carriage, with slider(carriage, on: ${held.on}, ...) and hinge(gear, on: motor).`);
        const { module, pressure } = bar.shape;
        if (Math.abs(module.num - gear.gear.module.num) > 1e-9 || Math.abs(pressure - gear.gear.pressure) > 1e-9) this.fail('BAD_SIZE', 'this gear and this rack cannot run together: their teeth differ', base.span, 'Draw the rack with meets: and the name of this gear.');
        const axis: JointAxis = { kind: 'ref', ref: { kind: 'sketchLine', sketchId: bar.sketchId, lineId: `${bar.name}_pitch` } };
        return { ...base, kind: 'gears', body, by, ratio: (gear.gear.teeth * module.num) / 2, axis, byAxis: gear.axis, rack: { spare: (module.num * Math.PI) / 2, ...(rolls ? { rolls } : {}) } };
      }
      if (this.drawnIn(b.need('first'), 'racks')) this.fail('NOT_A_GEAR', `'${by}' is a rack, and the first of the two is the gear that is turned`, b.need('first').span, 'Name the gear first and the rack second: gears(pinion, bar).');
      const [small, large] = [this.drawnIn(b.need('first'), 'pulleys'), this.drawnIn(b.need('second'), 'pulleys')];
      if (small && large) {
        const about = (p: { readonly sketchId: Id; readonly name: string }): JointAxis => ({ kind: 'gear', sketchId: p.sketchId, pointId: `${p.name}_c` });
        // A belt turns both the same way, and two gears turn against each other.
        return { ...base, kind: 'gears', body: free(b.need('second'), [by], true), by, ratio: -small.shape.teeth / large.shape.teeth, axis: about(large), byAxis: about(small) };
      }
      if (small || large) this.fail('NOT_A_GEAR', `'${this.body(b.need(small ? 'second' : 'first'))}' was not made from a sketch with one pulley, and the other one is a pulley`, b.need(small ? 'second' : 'first').span, 'A belt runs on two pulleys: draw both with pulley(teeth: ...).');
      const [first, second] = [this.gearOf(b.need('first')), this.gearOf(b.need('second'))];
      // A ring often is the housing that holds all the rest, and more than one planet runs in it. Whether it turns is seen when all joints are known.
      const ring = first.gear.inside === second.gear.inside ? undefined : first.gear.inside ? ('by' as const) : ('body' as const);
      if (first.gear.inside && second.gear.inside) this.fail('NOT_A_GEAR', 'both gears have their teeth inside, and these can never meet', base.span, 'Only the ring gets inside: true. The gear that runs in it is an ordinary gear.');
      if (ring && by === this.body(b.need('second'))) this.fail('SAME_BODY', `'${by}' cannot be joined to itself`, b.need('second').span, 'These two names are one body. A joint needs two bodies: make the second one without join:.');
      const body = ring ? this.body(b.need('second')) : free(b.need('second'), [by], true);
      if (Math.abs(first.gear.module.num - second.gear.module.num) > 1e-9) this.fail('BAD_SIZE', 'these gears cannot run together: their modules differ', base.span, 'Draw the second one with meets: and it gets the module of the first.');
      return { ...base, kind: 'gears', body, by, ratio: ((ring ? -1 : 1) * first.gear.teeth) / second.gear.teeth, axis: second.axis, byAxis: first.axis, teeth: [first.gear.teeth, second.gear.teeth], ...(ring ? { ring } : {}) };
    }
    if (op === 'rests') {
      const [body, on] = [this.body(b.need('body')), this.body(b.need('on'))];
      if (body === on) this.fail('SAME_BODY', `'${body}' cannot rest on itself`, b.need('on').span, 'These two names are one body. It needs two bodies: make the second one without join:.');
      const other = this.joints.find((j) => j.kind === 'rests' && j.body === body);
      if (other) this.fail('TWO_JOINTS', `'${body}' already rests on something, see '${other.id}'`, base.span, 'A part rests on one other part. Cams on one shaft can be one body: join them, or attach them to the shaft.');
      return { ...base, kind: 'rests', body, on };
    }
    if (op === 'attach') {
      const on = this.body(b.need('to'));
      const body = free(b.need('body'), [on]);
      this.gives(second);
      return { ...base, kind: 'fixed', body, on };
    }
    const holder = b.get('on');
    const on = holder ? this.body(holder) : undefined;
    const body = free(b.need('body'), on === undefined ? [] : [on]);
    const line = op === 'hinge' ? b.get('axis') : b.need('along');
    const shaft = line ? undefined : this.shaftAxis(on, b);
    // -Y is the axis Y the other way round.
    const against = ['-X', '-Y', '-Z'].find((x) => x === (line ? this.source.slice(line.span.start, line.span.end).replace(/\s/g, '') : shaft!.facing));
    const ref: AxisRef = against ? { kind: 'originAxis', axis: against[1] as 'X' } : line ? this.axis(line) : { kind: 'originAxis', axis: shaft!.facing as 'X' };
    const at = op === 'hinge' ? b.get('at') : undefined;
    if (at && ref.kind !== 'originAxis') this.fail('BAD_AXIS', 'at: goes with axis: X, Y or Z', at.span, 'A face, an edge or a line has its own place: leave out at:.');
    if (at && (at.t !== 'tuple' || at.items.length !== 3)) this.fail('EXPECTED_POINT', 'at is a place on the axis: (x, y, z)', at.span);
    const place = at?.t === 'tuple' ? (at.items.map((x) => this.quantity(x, LENGTH, 'length').num) as [number, number, number]) : shaft?.at;
    const named = ref.kind === 'edge' ? ref.edge.featureId : ref.kind === 'cylinder' ? ref.face.featureId : undefined;
    const size = (x: Value | undefined, otherwise: number): number => (!x ? otherwise : op === 'hinge' ? this.angle(x).num : this.length(x).num);
    const [from, to] = [size(b.get('from'), 0), size(b.get('to'), 2 * Math.PI)];
    if (from >= to) this.fail('BAD_SIZE', `from must be less than to`, (b.get('from') ?? b.get('to') ?? line ?? b).span, op === 'hinge' ? 'To turn the other way, write from: -110 deg, to: 0 deg.' : 'To slide the other way, write from: -80 mm, to: 0 mm.');
    const owner = named === undefined ? undefined : this.bodies.get(named);
    if (op === 'slider') this.gives(second);
    return { ...base, kind: op === 'slider' ? 'slider' : second ? 'closes' : 'hinge', body, ...(on !== undefined ? { on } : {}), axis: { kind: 'ref', ref, ...(owner !== undefined ? { body: owner } : {}), ...(place ? { at: place } : {}), ...(against ? { against: true as const } : {}) }, from, to };
  }

  /** A slider or a fixed place holds the part from now on, and the hinge it had closes the loop. */
  private gives(hinge: Joint | undefined): void {
    if (hinge?.kind === 'hinge') this.joints[this.joints.indexOf(hinge)] = { ...hinge, kind: 'closes' };
  }

  /** The shaft that a hinge without an axis turns about: that of the motor it is on. */
  private shaftAxis(on: Id | undefined, b: Bound): MotorShaft {
    const shaft = on === undefined ? undefined : this.shafts.get(on);
    const example = 'Such as hinge(lid, on: base, axis: X, at: (0, 30, 20)). Only on a motor may axis: be left out.';
    if (!shaft) this.fail('MISSING_SETTING', 'hinge needs axis: what it turns about', b.span, example);
    if (shaft.drawn) this.fail('MISSING_SETTING', `'${on}' sits on a sketch, so hinge needs axis:`, b.span, 'Name the round hole that goes on the shaft, such as axis: wheel.side(bore).');
    const moved = this.features.find((x) => ['move', 'rotate', 'place'].includes(x.kind) && this.bodies.get(x.id) === on);
    if (b.get('at') || moved || !shaft.at) this.fail('MISSING_SETTING', b.get('at') ? 'at: goes with axis: X, Y or Z' : moved ? `'${on}' was moved by '${moved.id}', so hinge needs axis:` : `'${on}' is more than one motor, so hinge needs axis: and at:`, b.span, b.get('at') ? 'Leave out at: too, and it turns about the shaft of the motor.' : example);
    return shaft;
  }

  /** The one gear, or the one rack, in the sketch that a body was made from. */
  protected drawnIn<K extends keyof Drawn>(v: Value, kind: K): { readonly sketchId: Id; readonly name: string; readonly shape: Drawn[K] } | undefined {
    const body = this.body(v);
    for (const f of this.features) {
      if (f.kind !== 'extrude' || this.bodies.get(f.id) !== body) continue;
      const sketchId = f.profiles[0]?.sketchId ?? '';
      const all = [...(this.sketches.get(sketchId)?.[kind] ?? [])] as [string, Drawn[K]][];
      if (all.length !== 1) continue;
      const gone = this.features.find((x) => ['move', 'rotate', 'place', 'scale'].includes(x.kind) && this.bodies.get(x.id) === body);
      const what = { gears: 'gear', racks: 'rack', pulleys: 'pulley', worms: 'worm' }[kind];
      if (gone) this.fail('GEAR_MOVED', `'${body}' was moved by '${gone.id}', and gears(...) needs a ${what} where it was drawn`, v.span, `Draw it in its place: ${kind === 'racks' ? 'meets:' : 'center: or meets:'} in its sketch, on a plane at its height. Then leave out '${gone.id}'.`);
      return { sketchId, name: all[0]![0], shape: all[0]![1] };
    }
    return undefined;
  }

  /** The gear a body was made from, and the line through its middle. */
  protected gearOf(v: Value): { readonly gear: GearShape; readonly axis: JointAxis } {
    const found = this.drawnIn(v, 'gears') ?? this.fail('NOT_A_GEAR', `'${this.body(v)}' was not made from a sketch with one gear`, v.span, 'Draw it with gear(teeth: ..., module: ...) in a sketch, and extrude that sketch.');
    return { gear: found.shape, axis: { kind: 'gear', sketchId: found.sketchId, pointId: `${found.name}_c` } };
  }

  /** Where a creating step puts its shape. */
  protected result(b: Bound): { operation: 'newBody' | 'join' | 'cut' | 'intersect'; target?: Id } {
    const given = (['cut', 'join', 'intersect'] as const).filter((k) => b.get(k));
    if (given.length > 1) this.fail('ONE_RESULT', `give one of cut, join and intersect, not ${given.join(' and ')}`, b.span);
    const k = given[0];
    return k ? { operation: k, target: this.body(b.need(k)) } : { operation: 'newBody' };
  }

  protected feature(op: string, base: StepBase, b: Bound, block?: readonly Statement[]): Feature {
    const flip = b.flag('flip');
    const bodyOr = (found: Id): Id => (b.get('body') ? this.body(b.need('body')) : found);
    const direction = <T extends string>(n: string, options: readonly T[], otherwise: T): T => (b.get(n) ? this.word(b.need(n), options) : otherwise);
    switch (op) {
      case 'sketch': {
        const plane = this.plane(b.need('on'), b.get('x'));
        const s = new SketchBuilder(this, base.id, plane.kind === 'face', this.frameOf(plane));
        if (!block) this.fail('NO_BLOCK', 'a sketch needs its shapes in { }', b.span, `Such as ${base.id} = sketch(on: XY) {\n  outline = circle(center: (0, 0), diameter: 10 mm)\n}`);
        const errors = this.errorCount();
        s.build(block);
        if (this.errorCount() > errors) throw new CompileFailure(null);
        this.sketches.set(base.id, s.data);
        this.guesses.set(base.id, s.data.guesses);
        this.sizes.set(base.id, s.data.sizes);
        const imported = b.get('imported');
        const f: SketchFeature = { ...base, kind: 'sketch', plane, entities: s.data.entities, constraints: s.data.constraints, ...(s.data.extra.length > 0 ? { extraEntities: s.data.extra } : {}), ...(imported ? { importedFrom: this.file(imported) } : {}) };
        return f;
      }
      case 'extrude':
        return this.extrude(base, b, flip);
      case 'revolve': {
        const profiles = this.profiles(b.need('profile'));
        const axis = b.need('axis');
        if (axis.t === 'ref' && axis.path.length === 1) this.fail('NOT_A_LINE', 'the axis of a revolve is a line drawn in the profile sketch', axis.span, `Add to the sketch: axis = line((0, 0), (0, 10), construction: true), then write axis: ${profiles[0]!.sketchId}.axis.`);
        const angle = b.get('angle');
        return { ...base, kind: 'revolve', profiles, axis: this.sketchLine(axis), angle: angle ? this.scalar(angle, 'angle') : { expr: '360 deg' }, ...this.result(b) };
      }
      case 'sweep': {
        const twist = b.get('twist');
        return { ...base, kind: 'sweep', profiles: this.profiles(b.need('profile')), path: this.route(b.need('path')), corner: direction('corners', ['mitre', 'round'], 'round'), orientation: direction('orientation', ['follow', 'upright', 'fixed'], 'follow'), ...(twist ? { twist: this.scalar(twist, 'angle') } : {}), ...this.result(b) };
      }
      case 'loft': {
        const end = b.get('end');
        const point = end ? (end.t === 'call' ? ({ kind: 'vertex', vertex: this.topo(end, 'vertex').refs[0]! } as const) : (([sketchId, p]) => ({ kind: 'sketchPoint', sketchId, point: p }) as const)(this.member(end))) : undefined;
        return { ...base, kind: 'loft', profiles: b.rest('profiles').flatMap((p) => this.profiles(p)), ...(point ? { endPoint: point } : {}), ruled: b.flag('ruled'), ...this.result(b) };
      }
      case 'rib': {
        const c = this.chain(b.need('curves'));
        const side = direction('side', ['centred', 'one', 'other'], 'centred');
        return { ...base, kind: 'rib', target: this.body(b.need('join')), ...c, thickness: this.size(b.need('thickness'), 'the thickness'), placement: side === 'one' ? 'oneSide' : side === 'other' ? 'otherSide' : 'centred', depth: this.size(b.need('depth'), 'the depth'), flip };
      }
      case 'surface':
        return { ...base, kind: 'surface', ...this.chain(b.need('curves')), depth: this.size(b.need('depth'), 'the depth'), flip };
      case 'import':
        return { ...base, kind: 'import', source: this.importSource(b, ['step', 'stl', '3mf'] as const) };
      case 'hole': {
        const at = b.need('at');
        const c = this.centres(at);
        const depth = b.get('depth');
        this.oneOf(b, 'a hole', ['depth', 'through']);
        const tip = b.get('tip');
        const bore = b.get('counterbore');
        const sink = b.get('countersink');
        if (bore && sink) this.fail('ONE_HEAD', 'a hole has a counterbore or a countersink, not both', b.span);
        const pair = (v: Value, what: string): readonly [Value, Value] => (v.t === 'tuple' && v.items.length === 2 ? [v.items[0]!, v.items[1]!] : this.fail('EXPECTED_SIZE', `${what} is (diameter, ${what === 'counterbore' ? 'depth' : 'angle'})`, v.span));
        const head = bore
          ? ({ kind: 'counterbore', diameter: this.size(pair(bore, 'counterbore')[0], 'the counterbore diameter'), depth: this.size(pair(bore, 'counterbore')[1], 'the counterbore depth') } as const)
          : sink
            ? ({ kind: 'countersink', diameter: this.size(pair(sink, 'countersink')[0], 'the countersink diameter'), angleDeg: this.scalar(pair(sink, 'countersink')[1], 'angle') } as const)
            : undefined;
        const sketch = this.features.find((x) => x.id === c.sketchId) as SketchFeature;
        const bodies = [...new Set(this.bodies.values())];
        const target = b.get('body') ? this.body(b.need('body')) : sketch.plane.kind === 'face' ? sketch.plane.target : bodies.length === 1 ? bodies[0]! : this.fail('BODY_NEEDED', 'say which body to drill', b.span, `Add body: with one of ${bodies.join(', ') || 'the bodies above'}.`);
        return { ...base, kind: 'hole', target, sketchId: c.sketchId, points: c.points, ...(flip ? { flip } : {}), diameter: this.size(b.need('diameter'), 'the diameter'), depth: depth ? { kind: 'blind', depth: this.size(depth, 'the depth'), ...(tip ? { drillPointAngle: this.scalar(tip, 'angle') } : {}) } : { kind: 'through' }, ...(head ? { head } : {}) };
      }
      case 'fillet': {
        const e = this.topo(b.need('edges'), 'edge');
        return { ...base, kind: 'fillet', target: bodyOr(e.body), edges: e.refs, radius: this.size(b.need('radius'), 'the radius') };
      }
      case 'chamfer': {
        const e = this.topo(b.need('edges'), 'edge');
        return { ...base, kind: 'chamfer', target: bodyOr(e.body), edges: e.refs, distance: this.size(b.need('distance'), 'the distance') };
      }
      case 'shell':
        return { ...base, kind: 'shell', target: this.body(b.need('body')), openFaces: this.topo(b.need('open'), 'face').refs, thickness: this.size(b.need('thickness'), 'the thickness'), direction: direction('direction', ['inward', 'outward'], 'inward') };
      case 'screw':
      case 'nut':
      case 'washer':
      case 'bearing':
      case 'motor':
      case 'insert':
      case 'part': {
        const given = b.need('size');
        // screw(M5, ...) and bearing(608, ...) can only mean one thing.
        const said = given.t === 'str' ? given.value : given.t === 'ref' || given.t === 'expr' ? this.words(given.span).trim() : '';
        const size = (op === 'motor' ? motorNamed(said) : op === 'part' ? partNamed(said) : undefined) ?? said;
        const motorLength = op === 'motor' ? b.get('length') : undefined;
        if (motorLength && MOTORS[size] && MOTORS[size].length === undefined) this.fail('UNKNOWN_SETTING', `a ${MOTORS[size].label} comes in one length`, motorLength.span, 'Leave length: out.');
        const sizes = standardSizes(op as StandardPartKind);
        const hash = op === 'part' ? b.get('sha256') : undefined;
        const own = hash ? { sha256: this.string(hash) } : undefined;
        if (own && !/^[0-9a-f]{64}$/.test(own.sha256)) this.fail('BAD_FILE', 'sha256 is the 64 letters and digits that name a stored shape', hash!.span, 'Copy the whole call as find_part or the Insert window gives it.');
        if (own && said === '') this.fail('NO_SUCH_PART', 'a part of your own needs its name', given.span);
        if (op === 'part' && !own && !sizes.includes(size)) {
          const near = searchParts(said).slice(0, 4).map((x) => x.call);
          this.fail('NO_SUCH_PART', `the library has no part ${size ? `'${size}'` : 'of that name'}`, given.span, near.length > 0 ? `Near it: ${near.join(', ')}.` : `It has ${partGroups()}: search it with other words. Draw what is not there as a plain body of its size.`);
        }
        if (!own && !sizes.includes(size)) this.fail('BAD_SIZE', `there is no ${op} ${size ? `'${size}'` : 'of that size'}`, given.span, `There are: ${sizes.map((x) => `"${x}"`).join(', ')}.`);
        const at = b.need('at');
        const drawn = (at.t === 'list' ? at.items : [at]).some((p) => p.t === 'ref' || p.t === 'call');
        const on = drawn ? { ...this.seats(at), ...(flip ? { flip: true as const } : {}) } : undefined;
        if (on && b.get('facing')) this.fail('ONE_DIRECTION', `a part on a sketch faces out of the sketch, so ${op} takes no facing: here`, b.get('facing')!.span, 'Leave facing: out. For the other way write flip: true.');
        if (!on && b.get('flip')) this.fail('ONE_DIRECTION', 'flip: goes with places of a sketch', b.get('flip')!.span, 'With at: (x, y, z) the direction is facing:, such as facing: -Z.');
        const places = on ? [] : (at.t === 'list' ? at.items : [at]).map((p) => {
          if (p.t !== 'tuple' || p.items.length !== 3) this.fail('EXPECTED_POINT', 'at is a place in space, (x, y, z), or a place in a sketch, or a list of them', p.span, 'Such as at: (10, 0, 5), at: [(10, 0, 5), (-10, 0, 5)], or at: spots.a for a point or a shape of the sketch spots.');
          return p.items.map((x) => this.scalar(x, 'length')) as unknown as readonly [ScalarInput, ScalarInput, ScalarInput];
        });
        if (!on && places.length === 0) this.fail('EXPECTED_POINT', 'at needs at least one place', at.span);
        const f = b.get('facing');
        const way = f ? this.words(f.span).replace(/[\s+]/g, '') : 'Z';
        const facing = FACINGS.find((x) => x === way) ?? this.fail('BAD_DIRECTION', 'expected a direction: X, -X, Y, -Y, Z or -Z', f!.span);
        const turn = b.get('turn');
        if (op === 'motor') {
          const one = at.t === 'list' ? (at.items.length === 1 ? at.items[0] : undefined) : at;
          this.shafts.set(base.id, { facing, ...(on ? { drawn: true as const } : {}), ...(one?.t === 'tuple' ? { at: one.items.map((x) => this.quantity(x, LENGTH, 'length').num) as [number, number, number] } : {}) });
        }
        return {
          ...base,
          kind: 'standardPart',
          part: op as StandardPartKind,
          size: own ? said : size,
          ...(own ? { file: own } : {}),
          ...(op === 'screw' ? { head: direction<ScrewHead>('head', ['socket', 'hex', 'countersunk'], 'socket'), length: this.size(b.need('length'), 'the length') } : {}),
          ...(motorLength ? { length: this.size(motorLength, 'the length') } : {}),
          places,
          facing,
          ...(on ? { on } : {}),
          ...(turn ? { turn: this.scalar(turn, 'angle') } : {}),
        };
      }
      case 'thread': {
        const on = b.need('on');
        const hole = on.t === 'ref' && on.path.length === 1 ? this.step(on.path[0]!.name, on.span, 'a hole') : undefined;
        if (hole && hole.kind !== 'hole') this.fail('NOT_A_HOLE', `'${hole.id}' is a ${hole.kind}; a thread goes on a round face or a hole`, on.span, `For a round face write ${hole.id}.side(curve).`);
        const point = b.get('point');
        const face = hole ? undefined : this.onlyFace(on);
        const length = b.get('length');
        const clearance = b.get('clearance');
        const subject = hole ? ({ kind: 'hole', featureId: hole.id, point: point ? this.member(point)[1] : hole.points?.length === 1 ? hole.points[0]! : this.fail('MISSING_SETTING', 'say which hole with point:', b.span) } as const) : ({ kind: 'face', face: face!.ref } as const);
        return {
          ...base,
          kind: 'thread',
          target: bodyOr(hole ? (hole as Extract<Feature, { kind: 'hole' }>).target : face!.body),
          threadType: direction('type', ['external', 'internal'], hole ? 'internal' : 'external'),
          subject,
          standard: direction('standard', ['ISO-metric', 'UNC', 'UNF', 'BSP', 'NPT', 'custom'], 'ISO-metric'),
          size: this.string(b.need('size')),
          pitch: this.size(b.need('pitch'), 'the pitch'),
          length: length ? { kind: 'length', value: this.size(length, 'the length') } : { kind: 'full' },
          hand: direction('hand', ['right', 'left'], 'right'),
          clearance: clearance ? this.scalar(clearance, 'length') : { expr: '0 mm' },
          representation: b.flag('real') ? 'real' : 'drawn',
        };
      }
      case 'draft': {
        const f = this.topo(b.need('faces'), 'face');
        const pull = b.get('pull');
        return { ...base, kind: 'draft', target: bodyOr(f.body), faces: f.refs, pull: pull ? this.axis(pull) : { kind: 'originAxis', axis: 'Z' }, neutral: this.plane(b.need('neutral')), angle: this.scalar(b.need('angle'), 'angle') };
      }
      case 'thicken': {
        const f = this.topo(b.need('faces'), 'face');
        return { ...base, kind: 'thicken', target: bodyOr(f.body), faces: f.refs, thickness: this.size(b.need('thickness'), 'the thickness'), direction: direction('direction', ['outward', 'inward'], 'outward') };
      }
      case 'linear_pattern':
      case 'circular_pattern':
      case 'mirror': {
        const { seeds, target } = this.seeds(b.need('of'), b.get('body'));
        const angle = b.get('angle');
        const join = b.get('join');
        return {
          ...base,
          kind: 'pattern',
          seedFeatureIds: seeds,
          spec:
            op === 'mirror'
              ? { type: 'mirror', plane: this.plane(b.need('plane')), ...(join ? { join: this.bool(join) } : {}) }
              : op === 'linear_pattern'
                ? { type: 'linear', axis: this.axis(b.need('along')), count: this.scalar(b.need('count'), 'number'), spacing: this.scalar(b.need('spacing'), 'length') }
                : { type: 'circular', axis: this.axis(b.need('about')), count: this.scalar(b.need('count'), 'number'), angle: angle ? this.scalar(angle, 'angle') : { expr: '360 deg' } },
          target,
        };
      }
      case 'union':
      case 'subtract':
      case 'common': {
        const ids = b.rest('bodies').map((x) => this.body(x));
        if (ids.length < 2) this.fail('TWO_NEEDED', `${op} needs two or more bodies`, b.span);
        return { ...base, kind: 'boolean', op: op === 'common' ? 'intersect' : op, target: ids[0]!, tools: ids.slice(1), ...(b.flag('keep') ? { keepTools: true } : {}) };
      }
      case 'split':
        return { ...base, kind: 'split', target: this.body(b.need('body')), plane: this.plane(b.need('plane')), keep: direction('keep', ['both', 'one'], 'both'), flip };
      case 'delete':
        return { ...base, kind: 'deleteBody', bodies: b.rest('bodies').map((x) => this.body(x)) };
      case 'move': {
        const by = b.need('by');
        if (by.t !== 'tuple' || by.items.length !== 3) this.fail('EXPECTED_VECTOR', 'by is how far along x, y and z: (0, 0, 10 mm)', by.span);
        const [x, y, z] = by.items.map((i) => this.scalar(i, 'length'));
        if (!b.flag('copy')) this.movesAll('move', b.need('body'));
        return { ...base, kind: 'move', target: this.body(b.need('body')), offset: { x: x!, y: y!, z: z! }, copy: b.flag('copy') };
      }
      case 'rotate':
        if (!b.flag('copy')) this.movesAll('rotate', b.need('body'));
        return { ...base, kind: 'rotate', target: this.body(b.need('body')), axis: this.axis(b.need('about')), angle: this.scalar(b.need('angle'), 'angle'), copy: b.flag('copy') };
      case 'channel': {
        const v = b.need('cable');
        const cable = v.t === 'ref' && v.path.length === 1 ? this.step(v.path[0]!.name, v.span, 'a cable') : this.fail('NOT_A_CABLE', 'cable is the name of a cable step', v.span, 'Such as channel(base, cable: power, open: Z).');
        if (cable.kind !== 'cable') this.fail('NOT_A_CABLE', `'${cable.id}' is no cable`, v.span, 'Draw the cable first: power = cable(from: ..., to: ..., diameter: 3 mm).');
        const side = b.get('open');
        const said = side ? this.words(side.span).replace(/[\s+]/g, '') : undefined;
        const open = side ? (FACINGS.find((x) => x === said) ?? this.fail('BAD_DIRECTION', 'expected a direction: X, -X, Y, -Y, Z or -Z', side.span)) : undefined;
        const play = b.get('play');
        return { ...base, kind: 'channel', target: this.body(b.need('body')), cable: { featureId: cable.id }, ...(open ? { open } : {}), ...(play ? { play: this.scalar(play, 'length') } : {}) };
      }
      case 'cable': {
        const spot = (p: Value, what: string): readonly [ScalarInput, ScalarInput, ScalarInput] => {
          if (p.t !== 'tuple' || p.items.length !== 3) this.fail('EXPECTED_POINT', `${what} is a place in space, (x, y, z)`, p.span, 'Such as cable(from: (0, 0, 5), to: (60, 20, 5), via: [(30, 0, 12)], diameter: 2 mm).');
          return p.items.map((x) => this.scalar(x, 'length')) as unknown as readonly [ScalarInput, ScalarInput, ScalarInput];
        };
        const via = b.get('via');
        const bend = b.get('bend');
        const route = [spot(b.need('from'), 'from'), ...(!via ? [] : (via.t === 'list' ? via.items : [via]).map((p) => spot(p, 'via'))), spot(b.need('to'), 'to')];
        const ends = b.get('pins');
        const pins = !ends ? undefined : (ends.t === 'tuple' || ends.t === 'list') && ends.items.length === 2 ? ends.items.map((x) => this.string(x).trim()) : this.fail('EXPECTED_PINS', 'pins is two names: what the start is joined to, and the end', ends.span, 'Such as pins: ("Pico GP5", "encoder A").');
        if (pins?.includes('')) this.fail('EXPECTED_PINS', 'a pin needs a name', ends!.span);
        return { ...base, kind: 'cable', route, diameter: this.scalar(b.need('diameter'), 'length'), ...(bend ? { bend: this.scalar(bend, 'length') } : {}), ...(pins ? { pins: pins as unknown as readonly [string, string] } : {}) };
      }
      case 'place': {
        const target = this.body(b.need('body'));
        const pair = (x: string, y: string, why: string): readonly [Value, Value] | undefined => {
          const [p, q] = [b.get(x), b.get(y)];
          if (!p && !q) return undefined;
          if (!p || !q) this.fail('MISSING_SETTING', `${p ? x : y} needs ${p ? y : x} too`, (p ?? q)!.span, why);
          return [p!, q!];
        };
        const touch = pair('face', 'on', 'Such as face: knob.bottom, on: shaft.top.');
        const line = pair('axis', 'around', 'Such as axis: wheel.side(bore), around: axle.side(rod).');
        if (!touch && !line) this.fail('MISSING_SETTING', 'place needs face and on, or axis and around, or all four', b.span, 'Such as place(knob, face: knob.bottom, on: shaft.top, axis: knob.side(bore), around: shaft.side(rod)). To move it by a distance, use move(knob, by: (0, 0, 10)).');
        const mine = (body: Id | undefined, v: Value, own: boolean): void => {
          if (body !== undefined && (body === target) !== own) this.fail('WRONG_BODY', own ? `this is on '${body}', and it must be on '${target}', the part that is placed` : `this is on '${target}', the part that is placed; it must be on another one`, v.span, 'face and axis are of the part itself. on and around are of what it goes to.');
        };
        const gap = b.get('gap');
        const turn = b.get('turn');
        if (gap && !touch) this.fail('MISSING_SETTING', 'gap needs face and on', gap.span);
        let touches: PlaceFeature['touch'];
        if (touch) {
          const { ref: face, body } = this.onlyFace(touch[0]);
          mine(body, touch[0], true);
          const on = this.plane(touch[1]);
          mine(on.kind === 'face' ? on.target : undefined, touch[1], false);
          touches = { face, on };
        }
        let along: PlaceFeature['line'];
        if (line) {
          const [axis, to] = [this.axis(line[0]), this.axis(line[1])];
          const holder = this.bodyOfAxis(to);
          mine(this.bodyOfAxis(axis), line[0], true);
          mine(holder, line[1], false);
          along = { axis, to, ...(holder !== undefined ? { target: holder } : {}) };
        }
        if (!b.flag('copy')) this.movesAll('place', b.need('body'));
        return { ...base, kind: 'place', target, ...(touches ? { touch: touches } : {}), ...(along ? { line: along } : {}), ...(gap ? { gap: this.scalar(gap, 'length') } : {}), ...(turn ? { turn: this.scalar(turn, 'angle') } : {}), copy: b.flag('copy') };
      }
      case 'scale':
        return { ...base, kind: 'scale', target: this.body(b.need('body')), factor: this.scalar(b.need('factor'), 'number'), copy: b.flag('copy') };
      case 'plane': {
        const from = b.get('from');
        const between = b.get('between');
        if (between) {
          if (between.t !== 'list' || between.items.length !== 2) this.fail('EXPECTED_LIST', 'between takes two planes: [XY, top_plane]', between.span);
          return { ...base, kind: 'referencePlane', spec: { method: 'midplane', a: this.plane(between.items[0]!), b: this.plane(between.items[1]!) } };
        }
        if (!from) this.fail('MISSING_SETTING', 'a plane needs the plane it is measured from', b.span, 'Such as plane(XY, offset: 20 mm).');
        const about = b.get('about');
        const angle = b.get('angle');
        const offset = b.get('offset');
        if (about || angle) {
          if (offset) this.fail('ONE_METHOD', 'give offset, or about and angle, not both', b.span, 'Use two plane steps.');
          return { ...base, kind: 'referencePlane', spec: { method: 'angle', base: this.plane(from), axis: this.axis(b.need('about')), angle: this.scalar(b.need('angle'), 'angle') } };
        }
        return { ...base, kind: 'referencePlane', spec: { method: 'offset', base: this.plane(from), distance: this.scalar(b.need('offset'), 'length') } };
      }
      case 'helix': {
        const edge = b.get('edge');
        const radius = b.get('radius');
        const turns = b.get('turns');
        const height = b.get('height');
        const end = b.get('end_radius');
        if (!edge === !radius) this.fail('MISSING_SETTING', 'a helix needs radius or edge (one of them)', b.span);
        if (!turns === !height) this.fail('MISSING_SETTING', 'a helix needs turns or height (one of them)', b.span);
        const about = b.get('about');
        return {
          ...base,
          kind: 'helix',
          start: edge ? { kind: 'circularEdge', edge: { ...this.topo(edge, 'edge').refs[0]!, cardinality: 'one' } } : { kind: 'radius', radius: this.size(radius!, 'the radius'), axis: about ? this.axis(about) : { kind: 'originAxis', axis: 'Z' } },
          pitch: this.size(b.need('pitch'), 'the pitch'),
          size: turns ? { kind: 'turns', turns: this.scalar(turns, 'number') } : { kind: 'height', height: this.size(height!, 'the height') },
          hand: direction('hand', ['right', 'left'], 'right'),
          ...(end ? { endRadius: this.scalar(end, 'length') } : {}),
        };
      }
    }
    return this.fail('UNKNOWN_STEP', `${op} cannot be built`, b.span);
  }

  protected extrude(base: StepBase, b: Bound, flipped: boolean): Feature {
    const profiles = this.profiles(b.need('profile'));
    const res = this.result(b);
    const distance = b.get('distance');
    const through = b.flag('through');
    const to = b.get('to');
    // A cut that goes through needs no distance as well.
    if (through && distance && !to && res.operation === 'cut') {
      const st = this.all.find((s) => s.kind === 'step' && s.value.span.start === b.span.start);
      const call = st?.value;
      this.fail('ONE_METHOD', 'an extrude takes only one of distance or through: true, and this gives both', b.span, 'Keep one, and remove the other.', call?.t === 'call' ? { edits: [this.without(call, distance)], says: `'${st!.name?.name}' goes right through, so its distance was removed` } : undefined);
    }
    this.oneOf(b, 'an extrude', ['distance', 'through', 'to'], 'Such as distance: 5 mm.');
    if (through && res.operation === 'newBody') this.fail('THROUGH_WHAT', 'through needs a body to go through', b.span, 'Add cut: with the name of the body.');
    const back = b.get('back');
    const symmetric = b.flag('symmetric');
    if ((back || (symmetric && !through)) && !distance) this.fail('DISTANCE_NEEDED', `${back ? 'back' : 'symmetric'} needs distance`, b.span);
    if (back && symmetric) this.fail('ONE_METHOD', 'give back or symmetric, not both', b.span);
    // On a face the normal points out of the body, so a cut goes the other way: into it. `flip` reverses either rule.
    const flip = flipped !== intoBody(this.features, profiles[0]!.sketchId, res.operation);
    // All the way through means both ways from a plane, which may lie in the middle of the part. `flip` chooses one side.
    const bothWays = through && res.operation === 'cut' && !b.get('flip') && !onFace(this.features, profiles[0]!.sketchId);
    const dir: ExtrudeDirection = symmetric || bothWays ? { kind: 'symmetric' } : back ? { kind: 'twoSided', flip } : { kind: 'oneSide', flip };
    let extent: ExtrudeExtent;
    if (through) extent = { kind: 'throughAll' };
    else if (to) {
      const plane = this.plane(to);
      const extra = b.get('extra');
      const offset = extra ? { offset: this.scalar(extra, 'length') } : {};
      extent = plane.kind === 'face' ? { kind: 'toFace', face: plane.face, ...offset } : { kind: 'toPlane', plane, ...offset };
    } else extent = { kind: 'blind', distance: this.size(distance!, 'the distance'), ...(back ? { distance2: this.size(back, 'back') } : {}) };
    const f: ExtrudeFeature = { ...base, kind: 'extrude', profiles, direction: dir, extent, ...res };
    const sk = this.sketches.get(profiles[0]!.sketchId);
    const turns = [...(sk?.turns ?? [])];
    if (turns.length === 0) return f;
    if (turns.length > 1) this.fail('ONE_TWIST', `${turns.map(([n]) => `'${n}'`).join(' and ')} each turn about their own middle, and one extrude can turn only one`, b.span, 'Draw each in a sketch of its own.');
    const wheel = sk!.gears.get(turns[0]![0]);
    const ends = this.reach(f);
    if (wheel?.worm && ends && Math.abs((ends[0] + ends[1]) / 2 - wheel.worm.height) > 0.05) {
      const h = wheel.worm.height;
      this.warn('WORM_OFF_CENTRE', `the axis of the worm lies ${fmt(Number(h.toFixed(3)))} mm above the sketch of this wheel, and the middle of the wheel at ${fmt(Number(((ends[0] + ends[1]) / 2).toFixed(3)))} mm`, b.span, h > 0 ? `Make its distance ${fmt(Number((2 * h).toFixed(3)))} mm, or draw it on a plane half its thickness below the axis of the worm.` : 'Draw it on a plane half its thickness below the axis of the worm.');
    }
    return { ...f, twist: { lead: { expr: turns[0]![1].text }, about: `${turns[0]![0]}_c` } };
  }

  protected route(v: Value): SweepPath {
    if (v.t === 'ref' && v.path.length === 1) {
      const f = this.step(v.path[0]!.name, v.span, 'a sketch or a helix');
      if (f.kind === 'helix') return { kind: 'helix', featureId: f.id };
    }
    const first = v.t === 'list' ? v.items[0] : v;
    if (first?.t === 'call') return { kind: 'edges', edges: this.topo(v, 'edge').refs };
    return { kind: 'sketchCurves', ...this.chain(v) };
  }

  /** Where bought parts sit in a sketch: at its points, or in the middle of its shapes. */
  private seats(v: Value): SketchSeats {
    const items = v.t === 'list' ? v.items : [v];
    const all = items.map((x): SketchSeats => {
      if (x.t === 'call' && x.path.length === 1 && x.path[0]!.name === 'middle') {
        const c = this.centres({ t: 'list', items: x.args.map((a) => a.value), span: x.span });
        return { sketchId: c.sketchId, spots: [c.points] };
      }
      if (x.t !== 'ref') this.fail('EXPECTED_POINT', 'at is a place in space, (x, y, z), or a place in a sketch, or a list of one kind', x.span, 'Such as at: (10, 0, 5), or at: spots.a for a point or a shape of the sketch spots.');
      const sk = x.path.length > 1 ? this.sketches.get(x.path[0]!.name) : undefined;
      const name = x.path.slice(1).map((p) => p.name).join('_');
      const has = (id: string): boolean => sk?.entities.some((e) => e.id === `${name}_${id}` && e.kind === 'point') === true;
      // The middle of a shape: its own centre, or halfway between two of its corners, or of its round ends.
      const middle = sk?.groups.has(name) !== true ? undefined : has('c') ? ['c'] : has('c3') ? ['c1', 'c3'] : has('c2') ? ['c1', 'c2'] : sk.entities.some((e) => e.id === `${name}_bottom`) ? ['p1', 'p3'] : undefined;
      if (middle) return { sketchId: x.path[0]!.name, spots: [middle.map((id) => `${name}_${id}`)] };
      const c = this.centres(x);
      return { sketchId: c.sketchId, spots: c.points.map((p) => [p]) };
    });
    const sketchId = all[0]?.sketchId ?? this.fail('EXPECTED_POINT', 'at needs at least one place', v.span);
    if (all.some((x) => x.sketchId !== sketchId)) this.fail('TWO_SKETCHES', 'the places must come from one sketch', v.span, 'Write one line for each sketch.');
    return { sketchId, spots: all.flatMap((x) => x.spots) };
  }

  /** Hole centres: a whole sketch, one point, a named ring or grid of points, or a list. */
  protected centres(v: Value): { sketchId: Id; points: Id[] } {
    if (v.t === 'list') {
      const parts = v.items.map((x) => this.centres(x));
      const sketchId = parts[0]?.sketchId ?? this.fail('NO_POINTS', 'expected one or more points', v.span);
      if (parts.some((p) => p.sketchId !== sketchId)) this.fail('TWO_SKETCHES', 'the points must come from one sketch', v.span);
      return { sketchId, points: parts.flatMap((p) => p.points) };
    }
    if (v.t !== 'ref') this.fail('EXPECTED_POINT', 'the places of holes are points of a sketch, not numbers', v.span, 'Draw them first: spots = sketch(on: BODY.top) { a = point((10, 5)) }, with a line for each point. Then write hole(spots, ...). The sketch lies on the face the drill enters.');
    const f = this.step(v.path[0]!.name, v.path[0]!.span, 'a sketch');
    const sk = this.sketches.get(f.id) ?? this.fail('NOT_A_SKETCH', `'${f.id}' is not a sketch`, v.span);
    const pointsOf = (id: Id): Id[] => {
      const e = sk.entities.find((x) => x.id === id);
      return e?.kind === 'point' ? [id] : e?.kind === 'circle' ? [e.center] : [];
    };
    if (v.path.length === 1) {
      const owned = new Set(sk.entities.flatMap((e) => (e.kind === 'line' || e.kind === 'arc' ? [e.start, e.end, ...(e.kind === 'arc' ? [e.center] : [])] : e.kind === 'spline' ? e.controlPoints : [])));
      const points = sk.entities.filter((e) => e.kind === 'point' && !owned.has(e.id) && !e.construction).map((e) => e.id);
      if (points.length === 0) this.fail('NO_POINTS', `sketch '${f.id}' has no points for holes`, v.span, 'Add points: a = point((10 mm, 0)), or marks = ring(point(), ...).');
      return { sketchId: f.id, points };
    }
    const name = v.path.slice(1).map((p) => p.name).join('_');
    const group = sk.groups.get(name);
    const points = (group ?? [name]).flatMap(pointsOf);
    if (points.length === 0) {
      this.member(v);
      this.fail('NO_POINTS', `'${name}' has no point for a hole`, v.span);
    }
    return { sketchId: f.id, points };
  }

  protected seeds(v: Value, bodyValue: Value | undefined): { seeds: Id[]; target: Id } {
    const items = v.t === 'list' ? v.items : [v];
    const steps = items.map((x) => (x.t === 'ref' && x.path.length === 1 ? this.step(x.path[0]!.name, x.span, 'a step') : this.fail('EXPECTED_STEP', 'expected the name of a step or a body', x.span, x.t === 'call' ? REPEAT_IN_SKETCH : undefined)));
    if (steps.length === 0) this.fail('EXPECTED_STEP', 'name what to repeat', v.span);
    const given = bodyValue ? this.body(bodyValue) : undefined;
    // One body on its own is repeated whole. A step that changed a body is repeated as a step.
    if (v.t !== 'list' && this.bodies.get(steps[0]!.id) === steps[0]!.id && given === undefined) return { seeds: [], target: steps[0]!.id };
    const target = given ?? this.bodies.get(steps[0]!.id) ?? this.fail('NOT_A_BODY', `'${steps[0]!.id}' changes no body, so it cannot be repeated`, items[0]!.span, steps[0]!.kind === 'sketch' ? REPEAT_IN_SKETCH : undefined);
    return { seeds: steps.map((s) => s.id), target };
  }

  protected importSource<F extends string>(b: Bound, formats: readonly F[]) {
    return { fileName: this.string(b.need('file')), format: this.word(b.need('format'), formats), units: this.word(b.need('units'), ['mm', 'cm', 'm', 'in'] as const), sha256: this.string(b.need('sha256')), bytes: this.number(b.need('bytes')), storage: 'blob' as const };
  }

  protected file(v: Value): SketchImportSource {
    if (v.t !== 'call' || v.path[0]!.name !== 'import') this.fail('BAD_IMPORT', 'expected import("name", format: dxf, ...)', v.span);
    return this.importSource(this.bind(v, OP_BY_NAME.get('import')!), ['dxf', 'svg'] as const);
  }
}

/** Whether an extrude goes against its sketch's normal unless told otherwise: a cut from a sketch on a face goes into the body. */
export function intoBody(features: readonly Feature[], sketchId: Id, operation: string): boolean {
  return operation === 'cut' && onFace(features, sketchId);
}

export function onFace(features: readonly Feature[], sketchId: Id): boolean {
  const s = features.find((f) => f.id === sketchId);
  return s?.kind === 'sketch' && s.plane.kind === 'face';
}

