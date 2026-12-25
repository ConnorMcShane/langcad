// The compiler's way from words to places: faces, edges, planes, axes and the regions of a sketch.

import { LENGTH, evaluateSource } from '../expr';
import { frameOnFace } from '../geometry/frames';
import type { PlaneFrame } from '../geometry/frames';
import { offsetFrame, ORIGIN_FRAMES, yDirOf } from '../geometry/frames';
import { edgeKeyFromFaces, facesOfEdgeKey } from '../schema/edge-keys';
import type { AxisRef, ExtrudeFeature, Feature, Id, OriginPlane, PlaneRef, ProfileRef, ScalarInput, TopoRef, TopoSelect, TopoType } from '../schema/types';
import { OP_BY_NAME, OPS, closest } from './catalog';
import type { DetectedRegion } from '../sketch/profiles';
import { SketchBuilder, materialRegions, regionsOf, type WormShape } from './sketch';
import { type Fix, type SourceSpan, type Value } from './syntax';
import { type Len, type Way, LOOKS, ORIGINS } from './compile-types';
import { Values } from './compile-values';

const LEVEL = 1e-6;

const NO_PRINT = { type: 'face', geom: 'unknown', centroid: [0, 0, 0] } as const;

const DIRECTIONS: Readonly<Record<string, readonly [number, number, number]>> = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1], '+X': [1, 0, 0], '+Y': [0, 1, 0], '+Z': [0, 0, 1], '-X': [-1, 0, 0], '-Y': [0, -1, 0], '-Z': [0, 0, -1] };

export abstract class Places extends Values {
  // ---------- faces and edges ----------

  /** The way the plane of a sketch faces, and its x direction. Undefined when only the built part can tell. */
  protected lie(p: PlaneRef): { normal: Way; xDir: Way } | undefined {
    if (p.kind === 'origin') return ORIGIN_FRAMES[p.plane];
    if (p.kind === 'referencePlane') {
      // A plane at a distance from another one faces as that one does.
      const plane = this.features.find((x) => x.id === p.featureId);
      return plane?.kind === 'referencePlane' && plane.spec.method === 'offset' ? this.lie(plane.spec.base) : undefined;
    }
    if (p.kind !== 'face' || p.face.query) return undefined;
    const f = this.features.find((x) => x.id === p.face.key.split('/')[0]);
    if (f?.kind !== 'extrude') return undefined;
    const way = Object.values(LOOKS).find((w) => this.facesThatLook(f, w).includes(p.face.key));
    return way && frameOnFace([0, 0, 0], way, p.xAxis);
  }

  /** Where the plane of a sketch lies. Undefined when only the built part can tell. */
  protected frameOf(p: PlaneRef): PlaneFrame | undefined {
    if (p.kind === 'origin') return ORIGIN_FRAMES[p.plane];
    const f = p.kind === 'referencePlane' ? this.features.find((x) => x.id === p.featureId) : undefined;
    if (f?.kind !== 'referencePlane' || f.spec.method !== 'offset') return undefined;
    const base = this.frameOf(f.spec.base);
    const far = this.sizeNow(f.spec.distance);
    return base && far !== undefined ? offsetFrame(base, far) : undefined;
  }

  protected sizeNow(size: ScalarInput): number | undefined {
    const v = evaluateSource(size.expr, this.env);
    return v.kind === 'num' ? v.value : undefined;
  }

  /** How far along the normal of its sketch an extrude reaches, when its text says it. */
  protected reach(f: Pick<ExtrudeFeature, 'extent' | 'direction'>): readonly [number, number] | undefined {
    if (f.extent.kind !== 'blind') return undefined;
    const far = this.sizeNow(f.extent.distance) ?? 0;
    const back = f.extent.distance2 ? (this.sizeNow(f.extent.distance2) ?? 0) : 0;
    if (f.direction.kind === 'symmetric') return [-far / 2, far / 2];
    return f.direction.flip ? [-far, back] : [-back, far];
  }

  /** The worm that a name means, with the middle of its thread along the normal of its sketch. */
  worm(path: readonly string[], here: SketchBuilder['data']): { readonly shape: WormShape; readonly name: string; readonly frame: PlaneFrame | undefined; readonly middle: number | undefined } | undefined {
    const step = path.length === 1 ? this.features.find((f) => f.id === path[0]) : undefined;
    const data = path.length === 2 ? this.sketches.get(path[0]!) : step?.kind === 'extrude' ? this.sketches.get(step.profiles[0]?.sketchId ?? '') : step ? this.sketches.get(step.id) : here;
    const found = data && (path.length === 1 && data !== here ? (data.worms.size === 1 ? [...data.worms][0] : undefined) : ([path.at(-1)!, data.worms.get(path.at(-1)!)] as const));
    if (!data || !found?.[1]) return undefined;
    const body = this.features.find((f): f is ExtrudeFeature => f.kind === 'extrude' && f.profiles[0]?.sketchId === data.id);
    const ends = body && this.reach(body);
    return { shape: found[1], name: `${data.id}.${found[0]}`, frame: data.frame, middle: ends && (ends[0] + ends[1]) / 2 };
  }

  /** The faces of an extrude that look one way: an end of it, or the outermost straight sides of its outline. More than one when they lie level. */
  protected facesThatLook(f: Extract<Feature, { kind: 'extrude' }>, way: Way): string[] {
    const sketchId = f.profiles[0]?.sketchId;
    const owner = this.features.find((x) => x.id === sketchId);
    const sk = sketchId === undefined ? undefined : this.sketches.get(sketchId);
    const frame = owner?.kind === 'sketch' ? this.lie(owner.plane) : undefined;
    if (!sk || !frame) return [];
    const dot = (a: Way, b: Way): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    // `top` is the end further along the normal, also when the extrude is flipped.
    const along = dot(frame.normal, way);
    if (Math.abs(along) > 1 - LEVEL) return [`${f.id}/cap:${along > 0 ? 'top' : 'bottom'}`];
    const [u, w] = [dot(frame.xDir, way), dot(yDirOf({ origin: [0, 0, 0], ...frame }), way)];
    if (f.twist || Math.abs(along) > LEVEL || Math.max(Math.abs(u), Math.abs(w)) < 1 - LEVEL) return [];
    const spots = new Map(sk.entities.flatMap((e) => (e.kind === 'point' ? [[e.id, e.x * u + e.y * w] as const] : [])));
    const drawn = sk.entities.filter((e) => e.kind !== 'point' && !e.construction);
    const reach = drawn.flatMap((e) => (e.kind === 'line' || e.kind === 'arc' ? [spots.get(e.start)!, spots.get(e.end)!] : e.kind === 'circle' ? [spots.get(e.center)! + e.radius] : []));
    const far = Math.max(...reach);
    return drawn.flatMap((e) => (e.kind === 'line' && far - spots.get(e.start)! < LEVEL && far - spots.get(e.end)! < LEVEL ? [`${f.id}/lat:${e.id}`] : []));
  }

  /** Faces or edges a value names, and the body they are on. */
  topo(v: Value, type: TopoType): { refs: TopoRef[]; body: Id } {
    if (v.t === 'list') {
      const parts = v.items.map((x) => this.topo(x, type));
      if (parts.length === 0) this.fail('EMPTY_SELECTION', `expected one or more ${type}s`, v.span);
      const body = parts[0]!.body;
      if (parts.some((p) => p.body !== body)) this.fail('TWO_BODIES', `these ${type}s are on different bodies`, v.span, 'Use one step for each body.');
      return { refs: parts.flatMap((p) => p.refs), body };
    }
    const one = (key: string, by: Id, query?: TopoSelect, many = false): { refs: TopoRef[]; body: Id } => {
      const body = this.bodies.get(by);
      if (body === undefined) this.fail('NOT_A_BODY', `'${by}' has no body, so it has no ${type}s`, v.span);
      return { refs: [{ featureId: by, type, key, fingerprint: { ...NO_PRINT, type }, cardinality: many ? 'many' : 'one', ...(query ? { query } : {}) }], body };
    };
    // step.top, step.bottom, step.start, step.end
    if (v.t === 'ref' && v.path.length === 2) {
      const named = this.step(v.path[0]!.name, v.path[0]!.span, `a step with ${type}s`);
      const f = this.drawn(named);
      const side = v.path[1]!.name;
      if (f.kind === 'sketch') this.fail('NOT_A_FACE', `'${f.id}' is a sketch; faces belong to the step that made the body`, v.span);
      if (type !== 'face') this.fail('EXPECTED_EDGE', `${f.id}.${side} is a face, and an edge is needed here`, v.span, `Write edges(${f.id}.${side}) for all edges of that face.`);
      const ends = f.kind === 'extrude' ? ['top', 'bottom'] : f.kind === 'revolve' || f.kind === 'sweep' || f.kind === 'loft' ? ['start', 'end', 'top', 'bottom'] : [];
      const way = LOOKS[side];
      if (way && f.kind === 'extrude') {
        const keys = this.facesThatLook(f, way);
        if (keys.length === 1) return one(keys[0]!, named.id);
        this.fail('NOT_A_FACE', keys.length === 0 ? `'${f.id}' has no flat face that looks ${side}` : `'${f.id}' has ${keys.length} faces that look ${side}`, v.path[1]!.span, keys.length === 0 ? `Its faces are ${f.id}.top, ${f.id}.bottom, and ${f.id}.side(curve) for each curve of its sketch.` : `Name one: ${keys.map((k) => (k.includes('/cap:') ? `${f.id}.${k.split(':')[1]}` : `${f.id}.side(${k.split(':')[1]})`)).join(', ')}.`);
      }
      if (!ends.includes(side)) this.fail('NOT_A_FACE', `'${f.id}' (${f.kind}) has no face called '${side}'`, v.path[1]!.span, ends.length > 0 ? `It has ${ends.slice(0, 2).join(' and ')}, and side(curve) for each curve of its sketch.` : 'Choose by position: faces(body, normal: +Z, furthest: +Z).');
      return one(`${f.id}/cap:${side}`, named.id);
    }
    if (v.t === 'ref' && v.path.length === 1) {
      const name = v.path[0]!.name;
      const f = this.step(name, v.span, `${type}s`);
      const has = this.bodies.has(f.id);
      this.fail(`EXPECTED_${type.toUpperCase()}`, `'${name}' is a step, and ${type}s are needed here`, v.span, has ? `Write ${type}s(${name}) for all of them, or narrow it: ${type === 'edge' ? `edges(${name}, parallel: Z), edges(${name}.top)` : `${name}.top, faces(${name}, normal: +Z)`}.` : undefined);
    }
    if (v.t !== 'call') this.fail(`EXPECTED_${type.toUpperCase()}`, `expected ${type}s`, v.span, type === 'edge' ? 'Such as edges(plate, parallel: Z).' : 'Such as plate.top or faces(plate, normal: +Z).');
    // step.side(curve)
    if (v.path.length === 2 && v.path[1]!.name === 'side') {
      const named = this.step(v.path[0]!.name, v.path[0]!.span, 'a step with faces');
      const f = this.drawn(named);
      if (type !== 'face') this.fail('EXPECTED_EDGE', 'side(...) is a face, and an edge is needed here', v.span, 'Write edges(...) around it for all its edges.');
      const curve = v.args[0]?.value;
      if (v.args.length !== 1 || !curve) this.fail('MISSING_SETTING', 'side needs the name of one curve of the sketch', v.span);
      const sketchId = 'profiles' in f ? f.profiles[0]?.sketchId : 'sketchId' in f ? f.sketchId : undefined;
      const sk = sketchId !== undefined ? this.sketches.get(sketchId) : undefined;
      let name = curve.t === 'ref' ? curve.path.map((p) => p.name).filter((p, i) => !(i === 0 && p === sketchId)).join('_') : curve.t === 'str' ? curve.value : this.fail('EXPECTED_CURVE', 'side needs the name of a curve of the sketch', curve.span);
      if (sk && curve.t === 'ref') {
        // A circle is one curve, and is often called by the name the first side of a path would have.
        if (name.endsWith('_1') && !sk.entities.some((e) => e.id === name) && sk.entities.some((e) => e.kind === 'circle' && e.id === name.slice(0, -2))) name = name.slice(0, -2);
        const group = sk.groups.get(name);
        if (group && group.length === 1) name = group[0]!;
        else if (group) this.fail('SHAPE_NOT_CURVE', `'${name}' has ${group.length} sides; name one`, curve.span, `They are ${group.join(', ')}. Or name the face by the way it looks: ${['front', 'back', 'left', 'right', 'up', 'down'].filter((w) => f.kind === 'extrude' && this.facesThatLook(f, LOOKS[w]!).length === 1).map((w) => `${f.id}.${w}`).join(', ')}.`);
        const base = name.replace(/\.\d+$/, '');
        if (![...sk.entities, ...sk.extra].some((e) => e.id === base)) {
          const near = closest(name, sk.entities.filter((e) => e.kind !== 'point').map((e) => e.id));
          this.fail('UNKNOWN_NAME', `the sketch of '${f.id}' has no curve '${name}'`, curve.span, `${near ? `Did you mean ${near}? ` : ''}Its curves: ${sk.entities.filter((e) => e.kind !== 'point').map((e) => e.id).slice(0, 20).join(', ')}. These are the walls round the outline; the face at the end of the extrude is ${f.id}.top.`);
        }
      }
      return one(`${f.id}/lat:${name}`, named.id);
    }
    const op = v.path.length === 1 ? v.path[0]!.name : '';
    if (op === 'edge' && type === 'edge') {
      // edge(body, face, face) says the same as edge(face, face): the faces know their body.
      const [first] = v.args;
      const spare = v.args.filter((x) => !x.name).length === 3 && first!.value.t === 'ref' && first!.value.path.length === 1 && this.bodies.has(first!.value.path[0]!.name);
      const b = this.bind(spare ? { ...v, args: v.args.slice(1) } : v, OP_BY_NAME.get('edge')!);
      const av = b.need('a');
      const many = b.flag('many');
      const near = b.get('near');
      if (near && many) this.fail('NAMED_FACES', 'near: chooses one edge, and many: takes them all', near.span, 'Leave one of the two out.');
      // Two faces can meet along several edges. The place then says which one.
      const between = (key: string, by: Id): { refs: TopoRef[]; body: Id } => {
        if (!near) return one(key, by, undefined, many);
        const pair = facesOfEdgeKey(key) ?? this.fail('NAMED_FACES', 'near: needs an edge named by its two faces', near.span, 'Such as edge(plate.top, plate.side(outline_right), near: (10, 0, 5)).');
        return one(this.written(v), by, { kind: 'select', between: pair, ...this.nearest(near) });
      };
      if (av.t === 'str') {
        const by = this.maker(b.get('of'), av);
        return between(av.value, by);
      }
      const x = this.topo(av, 'face');
      const y = this.topo(b.get('b') ?? this.fail('MISSING_SETTING', 'edge needs two faces', v.span, 'Such as edge(plate.top, plate.side(outline_right)).'), 'face');
      const [p, q] = [x.refs[0]!, y.refs[0]!];
      if (x.refs.length !== 1 || y.refs.length !== 1 || p.query || q.query) this.fail('NAMED_FACES', 'edge needs two faces by name, such as plate.top and plate.side(...)', v.span, 'To choose by position use edges(body, on: face, ...).');
      const by = b.get('of') ? this.maker(b.get('of'), av) : p.featureId;
      return between(edgeKeyFromFaces(p.key, q.key), by);
    }
    if ((op === 'face' && type === 'face') || (op === 'vertex' && type === 'vertex')) {
      const b = this.bind(v, OP_BY_NAME.get(op)!);
      const key = b.need('key');
      return one(this.string(key), this.maker(b.get('of'), key), undefined, b.flag('many'));
    }
    if ((op === 'edges' && type === 'edge') || (op === 'faces' && type === 'face')) {
      const b = this.bind(v, OP_BY_NAME.get(op)!);
      const of = b.need('of');
      const faces = (x: Value): { keys: string[]; body: Id } => {
        const r = this.topo(x, 'face');
        if (r.refs.some((f) => f.query)) this.fail('NAMED_FACES', 'name the faces here, such as plate.top', x.span, 'A rule inside a rule is not supported. Combine the rules in one selection.');
        return { keys: r.refs.map((f) => f.key), body: r.body };
      };
      const isStep = of.t === 'ref' && of.path.length === 1;
      const scope = isStep ? this.step(of.path[0]!.name, of.span, 'a body or a step') : undefined;
      const onFaces = scope ? undefined : faces(of);
      const body = scope ? this.body(of) : onFaces!.body;
      const also = op === 'edges' ? b.get('on') : undefined;
      const extra = also ? faces(also) : undefined;
      if (extra && extra.body !== body) this.fail('TWO_BODIES', 'these faces are on another body', also!.span);
      const dir = (n: string): readonly [number, number, number] | undefined => {
        const x = b.get(n);
        if (!x) return undefined;
        const w = x.t === 'expr' ? x.text.replace(/\s/g, '') : x.t === 'ref' && x.path.length === 1 ? x.path[0]!.name : '';
        return DIRECTIONS[w] ?? this.fail('BAD_DIRECTION', 'expected a direction: X, Y, Z, +Z, -X ...', x.span);
      };
      const size = (x: Value) => this.quantity(x, LENGTH, 'length');
      const near = b.get('near');
      const kind = b.get('kind');
      const radius = b.get('radius');
      const parallel = dir('parallel');
      const normal = op === 'faces' ? dir('normal') : undefined;
      const furthest = dir('furthest');
      const on = [...(onFaces?.keys ?? []), ...(extra?.keys ?? [])];
      if (onFaces && extra) this.fail('NAMED_FACES', 'give the faces once: either first or with on:', also!.span);
      // With a param in it, the formula is kept too, so the choice follows the part when a size changes.
      const round = (r: Len & { constant: boolean }): Partial<TopoSelect> => ({ radius: r.num, ...(r.constant ? {} : { radiusBy: { expr: r.text } }) });
      const query: TopoSelect = {
        kind: 'select',
        ...(scope && scope.id !== body ? { madeBy: scope.id } : {}),
        ...(on.length > 0 ? { on } : {}),
        ...(parallel ? { parallel } : {}),
        ...(normal ? { normal } : {}),
        ...(kind ? { geom: kind.t === 'str' ? kind.value : kind.t === 'ref' ? kind.path[0]!.name : this.fail('BAD_WORD', 'expected a kind such as line, circle, plane or cylinder', kind.span) } : {}),
        ...(radius ? round(size(radius)) : {}),
        ...(furthest ? { furthest } : {}),
        ...(near ? this.nearest(near) : {}),
      };
      return one(this.written(v), body, query, true);
    }
    if (op === 'edge' && type === 'face') this.fail('EXPECTED_FACE', 'edge(...) is an edge already', v.span, 'Leave out the edges( ) around it, such as fillet(edge(FACE_A, FACE_B), radius: 2 mm).', this.around(v));
    const near = closest(op, OPS.filter((o) => o.group === 'select').map((o) => o.name));
    if (v.path.length === 1 && v.path[0]!.name === 'plane') this.fail('PLANE_INSIDE', 'a plane is a step of its own, and a sketch takes its name', v.span, 'Write it above the sketch, such as: mid = plane(YZ, offset: 10 mm), and then sketch(on: mid).', this.ownLine(v, 'plane'));
    return this.fail(`EXPECTED_${type.toUpperCase()}`, `'${v.path.map((p) => p.name).join('.')}(...)' does not give ${type}s`, v.span, near ? `Did you mean ${near}?` : type === 'edge' ? 'Use edges(...) or edge(face, face).' : 'Use step.top, step.side(curve) or faces(...).');
  }

  /** The place of `near:`. With a param in it, the formulas are kept too, so the choice follows the part when a size changes. */
  private nearest(v: Value): Partial<TopoSelect> {
    if (v.t !== 'tuple' || v.items.length !== 3) this.fail('EXPECTED_POINT', 'near is a place (x, y, z)', v.span);
    const at = v.items.map((x) => this.quantity(x, LENGTH, 'length'));
    return { near: at.map((x) => x.num) as unknown as [number, number, number], ...(at.every((x) => x.constant) ? {} : { nearBy: at.map((x) => ({ expr: x.text })) }) };
  }

  /** For edges(edge(A, B)): the edges( ) around an edge that says nothing more. */
  protected around(v: Value): Fix | undefined {
    const open = /\bedges\(\s*$/.exec(this.source.slice(0, v.span.start));
    const close = /^\s*\)/.exec(this.source.slice(v.span.end));
    return open && close ? { edits: [{ span: { start: open.index, end: v.span.start }, text: '' }, { span: { start: v.span.end, end: v.span.end + close[0].length }, text: '' }], says: 'edges( ) around one edge(...) was removed' } : undefined;
  }

  /** The step a full name belongs to: said with `of`, or the first part of the name. */
  protected maker(of: Value | undefined, key: Value): Id {
    if (of) {
      if (of.t !== 'ref' || of.path.length !== 1) this.fail('EXPECTED_STEP', 'expected the name of a step', of.span);
      return this.step(of.path[0]!.name, of.span, 'a step').id;
    }
    const first = key.t === 'str' ? key.value.split('/')[0]! : '';
    return this.step(first, key.span, 'the step that made it').id;
  }

  protected onlyFace(v: Value): { ref: TopoRef; body: Id } {
    const { refs, body } = this.topo(v, 'face');
    if (refs.length !== 1) this.fail('ONE_FACE', 'one face is needed here', v.span);
    return { ref: { ...refs[0]!, cardinality: 'one' }, body };
  }

  protected plane(v: Value, x?: Value): PlaneRef {
    if (v.t === 'ref' && v.path.length === 1) {
      const n = v.path[0]!.name;
      const f = this.features.find((q) => q.id === n);
      if (ORIGINS.includes(n) && !f) return { kind: 'origin', plane: n as OriginPlane };
      const alias = { YX: 'XY', ZY: 'YZ', ZX: 'XZ', top: 'XY', front: 'XZ', right: 'YZ' }[n];
      if (alias && !f) this.fail('UNKNOWN_PLANE', `there is no plane '${n}'`, v.span, `Did you mean ${alias}? The origin planes are XY, YZ and XZ.`);
      const g = this.step(n, v.span, 'a plane');
      if (g.kind === 'referencePlane') return { kind: 'referencePlane', featureId: g.id };
      this.fail('NOT_A_PLANE', `'${n}' is a ${g.kind}, not a plane`, v.span, this.bodies.has(n) ? `A flat face is a plane too: ${n}.top.` : undefined);
    }
    const { ref, body } = this.onlyFace(v);
    return { kind: 'face', target: body, face: ref, ...(x ? { xAxis: this.word(x, ['X', 'Y', 'Z'] as const) } : {}) };
  }

  protected axis(v: Value): AxisRef {
    if (v.t === 'ref' && v.path.length === 1 && ['X', 'Y', 'Z'].includes(v.path[0]!.name)) return { kind: 'originAxis', axis: v.path[0]!.name as 'X' };
    if (v.t === 'ref' && v.path.length === 2 && this.sketches.has(v.path[0]!.name)) return this.sketchLine(v);
    if (v.t === 'call' && (v.path[0]!.name === 'edge' || v.path[0]!.name === 'edges')) {
      const { refs } = this.topo(v, 'edge');
      return { kind: 'edge', edge: { ...refs[0]!, cardinality: 'one' } };
    }
    if (v.t === 'ref' && v.path.length === 1) this.fail('NOT_AN_AXIS', `'${v.path[0]!.name}' is not an axis`, v.span, 'Use X, Y, Z, sketch.line, edge(...) or a round face.');
    return { kind: 'cylinder', face: this.onlyFace(v).ref };
  }

  /** The body an axis is on, when it is an edge or a round face. */
  protected bodyOfAxis(a: AxisRef): Id | undefined {
    return a.kind === 'edge' ? this.bodies.get(a.edge.featureId) : a.kind === 'cylinder' ? this.bodies.get(a.face.featureId) : undefined;
  }

  /** The step that drew a body: for a copy, the step that drew the first one. Its faces have the same names on the copy. */
  protected drawn(f: Feature): Feature {
    if (!('copy' in f) || !f.copy) return f;
    const first = this.features.find((x) => x.id === f.target);
    return first ? this.drawn(first) : f;
  }

  protected sketchLine(v: Value): Extract<AxisRef, { kind: 'sketchLine' }> {
    const [sketchId, id] = this.member(v);
    const e = this.sketches.get(sketchId)!.entities.find((x) => x.id === id);
    if (e?.kind !== 'line') this.fail('NOT_A_LINE', `'${id}' is not a straight line`, v.span);
    return { kind: 'sketchLine', sketchId, lineId: id };
  }

  /** sketch.name to the sketch and one of its entities. */
  protected member(v: Value): [Id, Id] {
    if (v.t !== 'ref' || v.path.length < 2) this.fail('EXPECTED_MEMBER', 'expected part of a sketch, such as base.axis', v.span, 'Write the sketch name, a dot, and the name inside it.');
    const sketchId = v.path[0]!.name;
    this.step(sketchId, v.path[0]!.span, 'a sketch');
    const sk = this.sketches.get(sketchId);
    if (!sk) this.fail('NOT_A_SKETCH', `'${sketchId}' is not a sketch`, v.path[0]!.span);
    const name = v.path.slice(1).map((p) => p.name).join('_');
    const all = [...sk.entities, ...sk.extra];
    if (all.some((e) => e.id === name)) return [sketchId, name];
    const g = sk.groups.get(name);
    if (g?.length === 1) return [sketchId, g[0]!];
    if (g) this.fail('SHAPE_NOT_CURVE', `'${name}' is a shape of ${g.length} curves; name one`, v.span, `They are ${g.slice(0, 20).join(', ')}.`);
    const near = closest(name, [...all.map((e) => e.id), ...sk.groups.keys()]);
    return this.fail('UNKNOWN_NAME', `sketch '${sketchId}' has nothing called '${name}'`, v.span, near ? `Did you mean ${near}?` : undefined);
  }

  // ---------- profiles ----------

  protected profiles(v: Value): ProfileRef[] {
    if (v.t === 'list') return v.items.flatMap((x) => this.profiles(x));
    if (v.t === 'call' && v.path.length === 1 && v.path[0]!.name === 'sketch' && v.block) this.fail('OWN_LINE', 'sketch(...) needs a line of its own, with a name', v.path[0]!.span, 'Write my_sketch = sketch(...) { ... } on the lines above, and use my_sketch here.', this.ownLine(v, 'sketch'));
    const nameTok = v.t === 'ref' || v.t === 'call' ? v.path[0]! : this.fail('EXPECTED_PROFILE', 'expected a sketch, or sketch.region(outline)', v.span);
    const f = this.step(nameTok.name, nameTok.span, 'a sketch');
    const sk = this.sketches.get(f.id);
    if (!sk) this.fail('NOT_A_SKETCH', `'${f.id}' is a ${f.kind}, and a profile comes from a sketch`, nameTok.span, `Such as ${f.id}2 = extrude(some_sketch, distance: 5 mm).`);
    const found = regionsOf({ entities: sk.entities, extraEntities: sk.extra });
    const regions = found?.regions ?? [];
    const ids = (r: (typeof regions)[number]): ProfileRef => ({ sketchId: f.id, outer: [...r.outer.entities], holes: r.holes.map((h) => [...h.entities]) });
    const describe = (): string => regions.slice(0, 12).map((r) => `[${r.outer.entities.join(', ')}]${r.holes.length > 0 ? ` with ${r.holes.length} hole${r.holes.length === 1 ? '' : 's'}` : ''}`).join('; ');
    if (v.t === 'ref' && v.path.length === 1) {
      const all = materialRegions(regions);
      if (all.length === 0) {
        const why = found?.issues[0];
        this.fail('NO_CLOSED_SHAPE', `sketch '${f.id}' has no closed outline${why ? `: ${why.message}` : ''}`, v.span, 'An outline must end where it starts, with no gaps. Construction curves do not count.');
      }
      return all.map(ids);
    }
    if (v.t === 'ref' && v.path.length === 2) return this.region(f.id, sk, regions, ids, describe, [v], undefined, v.span);
    if (v.t === 'call' && v.path.length === 2 && v.path[1]!.name === 'region') {
      const outer = v.args.filter((x) => !x.name);
      const holes = v.args.find((x) => x.name?.name === 'holes');
      const other = v.args.find((x) => x.name && x.name.name !== 'holes');
      if (other) this.fail('UNKNOWN_SETTING', `region has no setting '${other.name!.name}'`, other.name!.span, 'It takes the outline, and holes: [[...], ...].');
      if (outer.length !== 1) this.fail('MISSING_SETTING', 'region needs one outline: the name of a shape, or a list of curves', v.span);
      const o = outer[0]!.value;
      return this.region(f.id, sk, regions, ids, describe, o.t === 'list' ? o.items : [o], holes?.value, v.span);
    }
    return this.fail('EXPECTED_PROFILE', 'expected a sketch, or sketch.region(outline)', v.span);
  }

  protected curves(sketchId: Id, sk: SketchBuilder['data'], items: readonly Value[]): Id[] {
    return items.flatMap((x) => {
      const names = x.t === 'ref' ? x.path.map((p) => p.name) : x.t === 'str' ? [x.value] : this.fail('EXPECTED_CURVE', 'expected the name of a shape or curve', x.span);
      const name = (names[0] === sketchId && names.length > 1 ? names.slice(1) : names).join('_');
      const g = sk.groups.get(name);
      if (g) return g;
      if ([...sk.entities, ...sk.extra].some((e) => e.id === name.replace(/\.\d+$/, '').replace(/:outline:\d+$/, ''))) return [name];
      const near = closest(name, [...sk.groups.keys(), ...sk.entities.map((e) => e.id)]);
      return this.fail('UNKNOWN_NAME', `sketch '${sketchId}' has no shape '${name}'`, x.span, near ? `Did you mean ${near}?` : `Its shapes: ${[...sk.groups.keys()].slice(0, 20).join(', ')}.`);
    });
  }

  protected region(sketchId: Id, sk: SketchBuilder['data'], regions: readonly DetectedRegion[], ids: (r: DetectedRegion) => ProfileRef, describe: () => string, outer: readonly Value[], holes: Value | undefined, span: SourceSpan): ProfileRef[] {
    const names = this.curves(sketchId, sk, outer);
    if (holes) {
      if (holes.t !== 'list') this.fail('EXPECTED_LIST', 'holes is a list of outlines: [[a, b], [c]]', holes.span);
      const ref: ProfileRef = { sketchId, outer: [...new Set(names)].sort(), holes: holes.items.map((h) => [...new Set(this.curves(sketchId, sk, h.t === 'list' ? h.items : [h]))].sort()) };
      // Kept as written, also when the outline is not closed now: the build reports it, and the choice is not lost.
      return [ref];
    }
    const want = [...new Set(names)].sort().join(',');
    const hit = regions.filter((r) => [...r.outer.entities].sort().join(',') === want);
    if (hit.length === 0) this.fail('NO_CLOSED_SHAPE', `these curves do not bound one closed area of sketch '${sketchId}'`, span, regions.length > 0 ? `Areas: ${describe()}.` : 'The sketch has no closed area.');
    return hit.slice(0, 1).map(ids);
  }

  /** Open or closed curves in order: a whole sketch, or a list. */
  protected chain(v: Value): { sketchId: Id; curves: Id[] } {
    if (v.t === 'ref' && v.path.length === 1) {
      const f = this.step(v.path[0]!.name, v.span, 'a sketch');
      const sk = this.sketches.get(f.id);
      if (!sk) this.fail('NOT_A_SKETCH', `'${f.id}' is not a sketch`, v.span);
      const curves = [...sk.entities, ...sk.extra].filter((e) => e.kind !== 'point' && !('construction' in e && e.construction)).map((e) => e.id);
      if (curves.length === 0) this.fail('NO_CURVES', `sketch '${f.id}' has no curves`, v.span);
      return { sketchId: f.id, curves };
    }
    const items = v.t === 'list' ? v.items : [v];
    const out: Id[] = [];
    let sketchId: Id | undefined;
    for (const x of items) {
      if (x.t !== 'ref' || x.path.length < 2) this.fail('EXPECTED_MEMBER', 'expected curves such as route.line1', x.span);
      const s = x.path[0]!.name;
      this.step(s, x.path[0]!.span, 'a sketch');
      const sk = this.sketches.get(s) ?? this.fail('NOT_A_SKETCH', `'${s}' is not a sketch`, x.path[0]!.span);
      if (sketchId !== undefined && s !== sketchId) this.fail('TWO_SKETCHES', 'the curves must come from one sketch', x.span);
      sketchId = s;
      out.push(...this.curves(s, sk, [x]));
    }
    return { sketchId: sketchId ?? this.fail('NO_CURVES', 'expected one or more curves', v.span), curves: out };
  }

  /** A plane or a sketch written inside a step, put on a line of its own above it. */
  protected ownLine(v: Value, kind: 'plane' | 'sketch'): Fix | undefined {
    const st = this.all.find((s) => s.span.start <= v.span.start && v.span.end <= s.span.end);
    if (!st) return undefined;
    const wish = `${st.name?.name.replace(/_?sketch$/, '') || 'my'}_${kind}`;
    const name = new RegExp(`\\b${wish}\\b`).test(this.source) ? this.unused(kind) : wish;
    return { edits: [{ span: { start: st.span.start, end: st.span.start }, text: `${name} = ${kind === 'sketch' ? this.source.slice(v.span.start, v.span.end) : this.words(v.span)}\n` }, { span: v.span, text: name }], says: `the ${kind} written inside '${st.name?.name ?? 'a step'}' has a line of its own now, '${name}'` };
  }

  /** Moving or turning a shape that was joined takes the whole body along, which is hardly ever what was meant. */
  protected movesAll(op: string, v: Value): void {
    if (v.t !== 'ref') return;
    const f = this.features.find((x) => x.id === v.path[0]!.name);
    if (!f || !('operation' in f) || f.operation === 'newBody') return;
    const body = this.bodies.get(f.id);
    this.warn('MOVES_WHOLE_BODY', `'${f.id}' is part of '${body}', so this ${op} takes the whole of '${body}' along`, v.span, `To place only this shape, leave out the ${op}, and draw its sketch where the shape belongs, such as end = plane(YZ, offset: 64 mm) and sketch(on: end).`);
  }

  protected unused(op: string): string {
    let k = 1;
    while (new RegExp(`\\b${op}_${k}\\b`).test(this.source)) k++;
    return `${op}_${k}`;
  }
}
