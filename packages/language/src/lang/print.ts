// The CAD language printer (ADR-019): the feature history back to program text. It is the inverse of the compiler: compiling what
// this prints gives the same history (tests/lang-roundtrip.test.ts, every step kind). An edit made by hand in the app becomes
// program text through here, one statement at a time (see reconcile.ts).

import { bodyMap, intoBody, onFace, titleOf } from './compile';
import { facesOfEdgeKey } from '../schema/edge-keys';
import type { AxisRef, Configuration, Feature, Id, ModelDocument, Parameter, PlaneRef, PointSel, ProfileRef, SketchConstraint, SketchFeature, SketchImportSource, ImportSource, TopoRef, TopoSelect } from '../schema/types';
import { SKETCH_ORIGIN_ID } from '../schema/types';
import { fmt, keyOfRegion, materialRegions, regionsOf } from './sketch';
import { quoteName as q } from './syntax';

type Settings = readonly (string | false | undefined)[];
const call = (op: string, args: Settings): string => `${op}(${args.filter((x) => x !== false && x !== undefined).join(', ')})`;
const str = (s: string): string => JSON.stringify(s);
const tuple = (...n: (number | string)[]): string => `(${n.map((x) => (typeof x === 'number' ? fmt(x) : x)).join(', ')})`;
const point = (p: PointSel): string => (p.entity === SKETCH_ORIGIN_ID ? 'origin' : p.point === 'self' ? q(p.entity) : `${q(p.entity)}.${p.point}`);

const AXES: readonly (readonly [string, readonly [number, number, number]])[] = [['X', [1, 0, 0]], ['Y', [0, 1, 0]], ['Z', [0, 0, 1]], ['-X', [-1, 0, 0]], ['-Y', [0, -1, 0]], ['-Z', [0, 0, -1]]];
function direction(v: readonly number[], signed: boolean): string {
  const name = AXES.find(([, a]) => a.every((x, i) => x === v[i]))?.[0];
  if (name === undefined) throw new Error('this direction has no name');
  return signed && !name.startsWith('-') ? `+${name}` : name;
}

class Printer {
  private readonly bodies: Map<Id, Id>;
  private readonly byId: ReadonlyMap<Id, Feature>;
  constructor(private readonly doc: ModelDocument) {
    this.bodies = bodyMap(doc.features);
    this.byId = new Map(doc.features.map((f) => [f.id, f]));
  }

  // ---------- faces and edges ----------

  private face(key: string, by: Id): string {
    const m = /^(.*?)\/(cap|lat):([^/]+)$/.exec(key);
    if (m && m[1] === by && this.byId.has(by)) {
      const f = this.byId.get(by)!;
      const ends = f.kind === 'extrude' ? ['top', 'bottom'] : f.kind === 'revolve' || f.kind === 'sweep' || f.kind === 'loft' ? ['start', 'end', 'top', 'bottom'] : [];
      if (m[2] === 'cap' && ends.includes(m[3]!)) return `${q(by)}.${m[3]}`;
      if (m[2] === 'lat') {
        const sketchId = 'profiles' in f ? f.profiles[0]?.sketchId : undefined;
        const sk = sketchId !== undefined ? this.byId.get(sketchId) : undefined;
        const base = m[3]!.replace(/\.\d+$/, '');
        if (sk?.kind === 'sketch' && [...sk.entities, ...(sk.extraEntities ?? [])].some((e) => e.id === base)) return `${q(by)}.side(${q(m[3]!)})`;
      }
    }
    return call('face', [str(key), key.split('/')[0] !== by && `of: ${q(by)}`]);
  }

  topo(ref: TopoRef): string {
    const rule = ref.query?.kind === 'select' ? ref.query : undefined;
    if (rule && !rule.between) return this.select(ref, rule);
    const many = ref.cardinality === 'many' && 'many: true';
    if (ref.type === 'vertex') return call('vertex', [str(ref.key), ref.key.split('/')[0] !== ref.featureId && `of: ${q(ref.featureId)}`]);
    if (ref.type === 'face') {
      const t = this.face(ref.key, ref.featureId);
      if (!many) return t;
      return call('face', [str(ref.key), ref.key.split('/')[0] !== ref.featureId && `of: ${q(ref.featureId)}`, many]);
    }
    const pair = rule?.between ?? facesOfEdgeKey(ref.key);
    if (!pair) return call('edge', [str(ref.key), ref.key.split('/')[0] !== ref.featureId && `of: ${q(ref.featureId)}`, many]);
    const maker = (k: string): Id => k.split('/')[0]!;
    const [a, b] = maker(pair[0]) === ref.featureId || maker(pair[1]) !== ref.featureId ? pair : [pair[1], pair[0]];
    return call('edge', [this.face(a, maker(a)), this.face(b, maker(b)), maker(a) !== ref.featureId && `of: ${q(ref.featureId)}`, many, rule && this.near(rule)]);
  }

  private near(s: TopoSelect): string | undefined {
    return s.nearBy ? `near: (${s.nearBy.map((x) => x.expr).join(', ')})` : s.near && `near: ${tuple(...s.near)}`;
  }

  private select(ref: TopoRef, s: TopoSelect): string {
    const on = s.on?.map((k) => this.face(k, k.split('/')[0]!));
    const list = on && (on.length === 1 ? on[0]! : `[${on.join(', ')}]`);
    const body = q(s.madeBy ?? ref.featureId);
    return call(ref.type === 'edge' ? 'edges' : 'faces', [
      s.madeBy !== undefined || !list ? body : list,
      s.madeBy !== undefined && list ? `on: ${list}` : undefined,
      s.parallel && `parallel: ${direction(s.parallel, false)}`,
      s.normal && `normal: ${direction(s.normal, true)}`,
      s.geom !== undefined && `kind: ${/^[a-z]+$/i.test(s.geom) ? s.geom : str(s.geom)}`,
      s.radiusBy ? `radius: ${s.radiusBy.expr}` : s.radius !== undefined && `radius: ${fmt(s.radius)} mm`,
      s.furthest && `furthest: ${direction(s.furthest, true)}`,
      this.near(s),
    ]);
  }

  private topos(refs: readonly TopoRef[]): string {
    return refs.length === 1 ? this.topo(refs[0]!) : `[${refs.map((r) => this.topo(r)).join(', ')}]`;
  }

  private bodyOf(refs: readonly TopoRef[]): Id | undefined {
    return refs[0] && this.bodies.get(refs[0].featureId);
  }

  private plane(p: PlaneRef): string {
    if (p.kind === 'origin') return p.plane;
    if (p.kind === 'referencePlane') return q(p.featureId);
    if (this.bodies.get(p.face.featureId) !== p.target) throw new Error('the face is on another body');
    return this.topo(p.face);
  }

  axis(a: AxisRef | { readonly kind: 'referenceAxis'; readonly featureId: Id }): string {
    switch (a.kind) {
      case 'originAxis':
        return a.axis;
      case 'sketchLine':
        return `${q(a.sketchId)}.${q(a.lineId)}`;
      case 'edge':
        return this.topo(a.edge);
      case 'cylinder':
        return this.topo(a.face);
      case 'referenceAxis':
        throw new Error('no reference axis step exists');
    }
  }

  // ---------- profiles ----------

  private profiles(list: readonly ProfileRef[]): string[] {
    const out: string[] = [];
    for (let i = 0; i < list.length; i++) {
      const id = list[i]!.sketchId;
      const sk = this.byId.get(id);
      let run = 0;
      while (i + run < list.length && list[i + run]!.sketchId === id) run++;
      const all = sk?.kind === 'sketch' ? materialRegions(regionsOf(sk)?.regions ?? []).map((r) => keyOfRegion({ outer: r.outer.entities, holes: r.holes.map((h) => h.entities) })) : [];
      if (all.length > 0 && all.length === run && all.every((k, j) => k === keyOfRegion(list[i + j]!))) {
        out.push(q(id));
        i += run - 1;
        continue;
      }
      const p = list[i]!;
      const names = (x: readonly Id[]): string => `[${x.map(q).join(', ')}]`;
      out.push(`${q(id)}.region(${names(p.outer)}, holes: [${p.holes.map(names).join(', ')}])`);
    }
    return out;
  }

  private profile(list: readonly ProfileRef[]): string {
    const p = this.profiles(list);
    return p.length === 1 ? p[0]! : `[${p.join(', ')}]`;
  }

  private chain(sketchId: Id, curves: readonly Id[]): string {
    const sk = this.byId.get(sketchId);
    if (sk?.kind === 'sketch') {
      const all = [...sk.entities.filter((e) => e.kind !== 'point'), ...(sk.extraEntities ?? [])].filter((e) => !('construction' in e && e.construction)).map((e) => e.id);
      if (all.length === curves.length && all.every((c, i) => c === curves[i])) return q(sketchId);
    }
    return `[${curves.map((c) => `${q(sketchId)}.${q(c)}`).join(', ')}]`;
  }

  // ---------- sketches ----------

  private sketch(f: SketchFeature): string {
    const lines: string[] = [];
    const cons = (e: { readonly construction?: boolean }): string | false => e.construction === true && 'construction: true';
    // Points first: a curve is written after the points it uses.
    for (const e of f.entities) if (e.kind === 'point') lines.push(`${q(e.id)} = ${call('point', [`guess: ${tuple(e.x, e.y)}`, cons(e)])}`);
    for (const e of f.entities) {
      if (e.kind === 'line') lines.push(`${q(e.id)} = ${call('line', [q(e.start), q(e.end), cons(e)])}`);
      else if (e.kind === 'circle') lines.push(`${q(e.id)} = ${call('circle', [q(e.center), `guess: ${fmt(e.radius)}`, cons(e)])}`);
      else if (e.kind === 'arc') lines.push(`${q(e.id)} = ${call('arc', [q(e.center), q(e.start), q(e.end), cons(e)])}`);
      else if (e.kind === 'spline') lines.push(`${q(e.id)} = ${call('spline', [...e.controlPoints.map(q), cons(e)])}`);
    }
    for (const e of f.extraEntities ?? []) {
      if (e.kind === 'ellipse') lines.push(`${q(e.id)} = ${call('ellipse', [q(e.center), `radii: ${tuple(e.majorRadius, e.minorRadius)}`, e.rotation !== 0 && `rotation: ${fmt(e.rotation)} rad`, cons(e)])}`);
      else if (e.kind === 'text') lines.push(`${q(e.id)} = ${call('text', [str(e.value), `at: ${q(e.anchor)}`, `height: ${fmt(e.height)} mm`, e.align && `align: ${e.align}`, e.font !== 'Helvetiker' && `font: ${str(e.font)}`, e.rotation !== 0 && `rotation: ${fmt(e.rotation)} rad`])}`);
      else lines.push(`${q(e.id)} = ${call('use_edge', [this.topo(e.source), `start: ${q(e.start)}`, `end: ${q(e.end)}`, e.range && `range: ${tuple(e.range.start, e.range.end)}`, cons(e)])}`);
    }
    for (const c of f.constraints) lines.push(this.constraint(c));
    const head = call('sketch', [`on: ${this.plane(f.plane)}`, f.plane.kind === 'face' && f.plane.xAxis !== undefined && `x: ${f.plane.xAxis}`, f.importedFrom && `imported: ${this.file(f.importedFrom)}`, ...this.common(f)]);
    return `${head} {\n${lines.map((l) => `  ${l}\n`).join('')}}`;
  }

  private constraint(c: SketchConstraint): string {
    const k = c.constraint;
    const args = ((): [string, string[]] => {
      switch (k.kind) {
        case 'horizontal':
        case 'vertical':
          return [k.kind, [q(k.line)]];
        case 'parallel':
        case 'perpendicular':
        case 'tangent':
        case 'equal':
        case 'concentric':
        case 'collinear':
          return [k.kind, [q(k.a), q(k.b)]];
        case 'coincident':
          return [k.kind, [point(k.a), point(k.b)]];
        case 'midpoint':
          return [k.kind, [point(k.point), q(k.line)]];
        case 'symmetric':
          return [k.kind, [point(k.a), point(k.b), typeof k.about === 'string' ? q(k.about) : point(k.about)]];
        case 'pointOnCurve':
          return ['on_curve', [point(k.point), q(k.curve)]];
        case 'fixed':
          return [k.kind, [point(k.point), ...(k.at ? [`at: ${tuple(k.at.x.expr, k.at.y.expr)}`] : [])]];
        case 'distance':
          return ['distance', [point(k.a), point(k.b), k.value.expr]];
        case 'horizontalDistance':
          return ['distance_x', [point(k.a), point(k.b), k.value.expr]];
        case 'verticalDistance':
          return ['distance_y', [point(k.a), point(k.b), k.value.expr]];
        case 'distanceToLine':
          return ['distance', [point(k.a), q(k.line), k.value.expr]];
        case 'distanceBetweenLines':
          return ['distance', [q(k.a), q(k.b), k.value.expr]];
        case 'angle':
          return [k.kind, [q(k.a), q(k.b), k.value.expr]];
        case 'radius':
        case 'diameter':
          return [k.kind, [q(k.entity), k.value.expr]];
        case 'offset':
          return [k.kind, [...k.pairs.map((p) => `[${q(p.original)}, ${q(p.copy)}, ${p.side}]`), `distance: ${k.value.expr}`]];
      }
    })();
    return `${q(c.id)} = ${call(args[0], [...args[1], !c.enabled && 'reference: true', c.labelOffset && `label: ${tuple(c.labelOffset.dx, c.labelOffset.dy)}`])}`;
  }

  private file(s: ImportSource | SketchImportSource): string {
    return call('import', this.fileArgs(s));
  }
  private fileArgs(s: ImportSource | SketchImportSource): string[] {
    return [str(s.fileName), `format: ${q(s.format)}`.replace(/`3mf`/, '"3mf"'), `units: ${s.units}`, `sha256: ${str(s.sha256)}`, `bytes: ${s.bytes}`];
  }

  // ---------- steps ----------

  private common(f: Feature): Settings {
    return [f.suppressed && 'suppressed: true', f.comment !== undefined && `note: ${str(f.comment)}`];
  }

  private result(f: { readonly operation: string; readonly target?: Id }): string | false {
    if (f.operation === 'newBody') return false;
    if (f.target === undefined) throw new Error('no body is chosen');
    return `${f.operation}: ${q(f.target)}`;
  }

  private value(f: Exclude<Feature, SketchFeature>): string {
    const c = this.common(f);
    const target = (t: Id, found: Id | undefined): string | false => t !== found && `body: ${q(t)}`;
    switch (f.kind) {
      case 'extrude': {
        const d = f.direction;
        const e = f.extent;
        const against = d.kind !== 'symmetric' && d.flip;
        const usual = d.kind !== 'symmetric' && intoBody(this.doc.features, f.profiles[0]?.sketchId ?? '', f.operation);
        const to = e.kind === 'toFace' ? this.topo(e.face) : e.kind === 'toPlane' ? this.plane(e.plane) : undefined;
        if (e.kind === 'throughAll' && d.kind === 'twoSided') throw new Error('through all has no second distance');
        // A through cut from a plane goes both ways unless flip is written, so one side is written as flip: true or false.
        const free = e.kind === 'throughAll' && f.operation === 'cut' && !onFace(this.doc.features, f.profiles[0]?.sketchId ?? '');
        return call('extrude', [
          this.profile(f.profiles),
          e.kind === 'blind' && `distance: ${e.distance.expr}`,
          e.kind === 'throughAll' && 'through: true',
          to !== undefined && `to: ${to}`,
          (e.kind === 'toFace' || e.kind === 'toPlane') && e.offset && `extra: ${e.offset.expr}`,
          d.kind === 'symmetric' && !free && 'symmetric: true',
          e.kind === 'blind' && e.distance2 && `back: ${e.distance2.expr}`,
          free ? d.kind === 'oneSide' && `flip: ${d.flip}` : against !== usual && 'flip: true',
          this.result(f),
          ...c,
        ]);
      }
      case 'revolve':
        return call('revolve', [this.profile(f.profiles), `axis: ${this.axis(f.axis)}`, f.angle.expr !== '360 deg' && `angle: ${f.angle.expr}`, this.result(f), ...c]);
      case 'sweep':
        return call('sweep', [
          this.profile(f.profiles),
          `path: ${f.path.kind === 'helix' ? q(f.path.featureId) : f.path.kind === 'edges' ? `[${f.path.edges.map((e) => this.topo(e)).join(', ')}]` : this.chain(f.path.sketchId, f.path.curves)}`,
          f.corner !== 'round' && `corners: ${f.corner}`,
          f.orientation !== 'follow' && `orientation: ${f.orientation}`,
          f.twist && `twist: ${f.twist.expr}`,
          this.result(f),
          ...c,
        ]);
      case 'loft':
        return call('loft', [...this.profiles(f.profiles), f.endPoint && `end: ${f.endPoint.kind === 'vertex' ? this.topo(f.endPoint.vertex) : `${q(f.endPoint.sketchId)}.${q(f.endPoint.point)}`}`, f.ruled && 'ruled: true', this.result(f), ...c]);
      case 'rib':
        return call('rib', [this.chain(f.sketchId, f.curves), `join: ${q(f.target)}`, `thickness: ${f.thickness.expr}`, `depth: ${f.depth.expr}`, f.placement !== 'centred' && `side: ${f.placement === 'oneSide' ? 'one' : 'other'}`, f.flip && 'flip: true', ...c]);
      case 'surface':
        return call('surface', [this.chain(f.sketchId, f.curves), `depth: ${f.depth.expr}`, f.flip && 'flip: true', ...c]);
      case 'standardPart': {
        const spot = (id: string): string => `${q(f.on!.sketchId)}.${q(id)}`;
        const places = f.on ? f.on.spots.map((s) => (s.length === 1 ? spot(s[0]!) : `middle(${s.map(spot).join(', ')})`)) : f.places.map((p) => tuple(...p.map((x) => x.expr)));
        return call(f.part, [
          str(f.size),
          f.length && `length: ${f.length.expr}`,
          f.part === 'screw' && f.head !== 'socket' && `head: ${f.head}`,
          `at: ${places.length === 1 ? places[0] : `[${places.join(', ')}]`}`,
          !f.on && f.facing !== 'Z' && `facing: ${f.facing}`,
          f.on?.flip && 'flip: true',
          f.turn && `turn: ${f.turn.expr}`,
          f.file && `sha256: ${str(f.file.sha256)}`,
          ...c,
        ]);
      }
      case 'import':
        return call('import', [...this.fileArgs(f.source), ...c]);
      case 'hole': {
        if (f.sketchId === undefined || !f.points) throw new Error('a hole of the first version');
        const points = f.points.map((p) => `${q(f.sketchId!)}.${q(p)}`);
        const h = f.head;
        return call('hole', [
          points.length === 1 ? points[0] : `[${points.join(', ')}]`,
          `diameter: ${f.diameter.expr}`,
          f.depth.kind === 'blind' ? `depth: ${f.depth.depth.expr}` : 'through: true',
          h?.kind === 'counterbore' && `counterbore: ${tuple(h.diameter.expr, h.depth.expr)}`,
          h?.kind === 'countersink' && `countersink: ${tuple(h.diameter.expr, h.angleDeg.expr)}`,
          f.depth.kind === 'blind' && f.depth.drillPointAngle && `tip: ${f.depth.drillPointAngle.expr}`,
          f.flip === true && 'flip: true',
          `body: ${q(f.target)}`,
          ...c,
        ]);
      }
      case 'fillet':
        return call('fillet', [this.topos(f.edges), `radius: ${f.radius.expr}`, target(f.target, this.bodyOf(f.edges)), ...c]);
      case 'chamfer':
        return call('chamfer', [this.topos(f.edges), `distance: ${f.distance.expr}`, target(f.target, this.bodyOf(f.edges)), ...c]);
      case 'shell':
        return call('shell', [q(f.target), `open: ${this.topos(f.openFaces)}`, `thickness: ${f.thickness.expr}`, f.direction !== 'inward' && `direction: ${f.direction}`, ...c]);
      case 'thread': {
        const hole = f.subject.kind === 'hole' ? this.byId.get(f.subject.featureId) : undefined;
        const on = f.subject.kind === 'hole' ? q(f.subject.featureId) : this.topo(f.subject.face);
        const at = hole?.kind === 'hole' && f.subject.kind === 'hole' ? `point: ${q(hole.sketchId ?? '')}.${q(f.subject.point)}` : undefined;
        return call('thread', [
          on,
          at,
          `size: ${str(f.size)}`,
          `pitch: ${f.pitch.expr}`,
          f.length.kind === 'length' && `length: ${f.length.value.expr}`,
          f.threadType !== (f.subject.kind === 'hole' ? 'internal' : 'external') && `type: ${f.threadType}`,
          f.clearance.expr !== '0 mm' && `clearance: ${f.clearance.expr}`,
          f.hand !== 'right' && `hand: ${f.hand}`,
          f.representation === 'real' && 'real: true',
          f.standard !== 'ISO-metric' && `standard: ${f.standard}`,
          target(f.target, hole?.kind === 'hole' ? hole.target : f.subject.kind === 'face' ? this.bodyOf([f.subject.face]) : undefined),
          ...c,
        ]);
      }
      case 'draft':
        return call('draft', [this.topos(f.faces), `angle: ${f.angle.expr}`, !(f.pull.kind === 'originAxis' && f.pull.axis === 'Z') && `pull: ${this.axis(f.pull)}`, `neutral: ${this.plane(f.neutral)}`, target(f.target, this.bodyOf(f.faces)), ...c]);
      case 'thicken':
        return call('thicken', [this.topos(f.faces), `thickness: ${f.thickness.expr}`, f.direction !== 'outward' && `direction: ${f.direction}`, target(f.target, this.bodyOf(f.faces)), ...c]);
      case 'pattern': {
        const s = f.spec;
        const whole = f.seedFeatureIds.length === 0;
        if (whole && f.target === undefined) throw new Error('nothing is repeated');
        const of = whole ? q(f.target!) : f.seedFeatureIds.length === 1 ? q(f.seedFeatureIds[0]!) : `[${f.seedFeatureIds.map(q).join(', ')}]`;
        const body = !whole && f.target !== undefined && `body: ${q(f.target)}`;
        if (s.type === 'mirror') return call('mirror', [of, `plane: ${this.plane(s.plane)}`, s.join === false && 'join: false', body, ...c]);
        if (s.type === 'linear') return call('linear_pattern', [of, `along: ${this.axis(s.axis)}`, `count: ${s.count.expr}`, `spacing: ${s.spacing.expr}`, body, ...c]);
        return call('circular_pattern', [of, `about: ${this.axis(s.axis)}`, `count: ${s.count.expr}`, s.angle.expr !== '360 deg' && `angle: ${s.angle.expr}`, body, ...c]);
      }
      case 'boolean':
        return call(f.op === 'intersect' ? 'common' : f.op, [q(f.target), ...f.tools.map(q), f.keepTools === true && 'keep: true', ...c]);
      case 'split':
        return call('split', [q(f.target), `plane: ${this.plane(f.plane)}`, f.keep !== 'both' && `keep: ${f.keep}`, f.flip && 'flip: true', ...c]);
      case 'deleteBody':
        return call('delete', [...f.bodies.map(q), ...c]);
      case 'move':
        return call('move', [q(f.target), `by: ${tuple(f.offset.x.expr, f.offset.y.expr, f.offset.z.expr)}`, f.copy && 'copy: true', ...c]);
      case 'rotate':
        return call('rotate', [q(f.target), `about: ${this.axis(f.axis)}`, `angle: ${f.angle.expr}`, f.copy && 'copy: true', ...c]);
      case 'place':
        return call('place', [
          q(f.target),
          ...(f.touch ? [`face: ${this.topo(f.touch.face)}`, `on: ${this.plane(f.touch.on)}`] : []),
          f.gap && `gap: ${f.gap.expr}`,
          ...(f.line ? [`axis: ${this.axis(f.line.axis)}`, `around: ${this.axis(f.line.to)}`] : []),
          f.turn && `turn: ${f.turn.expr}`,
          f.copy && 'copy: true',
          ...c,
        ]);
      case 'channel':
        return call('channel', [q(f.target), `cable: ${q(f.cable.featureId)}`, f.open && `open: ${f.open}`, f.play && `play: ${f.play.expr}`, ...c]);
      case 'cable': {
        const spots = f.route.map((p) => tuple(...p.map((x) => x.expr)));
        return call('cable', [
          `from: ${spots[0]}`,
          `to: ${spots.at(-1)}`,
          spots.length > 2 && `via: [${spots.slice(1, -1).join(', ')}]`,
          `diameter: ${f.diameter.expr}`,
          f.bend && `bend: ${f.bend.expr}`,
          f.pins && `pins: (${f.pins.map(str).join(', ')})`,
          ...c,
        ]);
      }
      case 'scale':
        return call('scale', [q(f.target), `factor: ${f.factor.expr}`, f.copy && 'copy: true', ...c]);
      case 'referencePlane': {
        const s = f.spec;
        if (s.method === 'offset') return call('plane', [this.plane(s.base), `offset: ${s.distance.expr}`, ...c]);
        if (s.method === 'angle') return call('plane', [this.plane(s.base), `about: ${this.axis(s.axis)}`, `angle: ${s.angle.expr}`, ...c]);
        return call('plane', [`between: [${this.plane(s.a)}, ${this.plane(s.b)}]`, ...c]);
      }
      case 'helix':
        return call('helix', [
          f.start.kind === 'radius' ? `radius: ${f.start.radius.expr}` : `edge: ${this.topo(f.start.edge)}`,
          f.start.kind === 'radius' && !(f.start.axis.kind === 'originAxis' && f.start.axis.axis === 'Z') && `about: ${this.axis(f.start.axis)}`,
          `pitch: ${f.pitch.expr}`,
          f.size.kind === 'turns' ? `turns: ${f.size.turns.expr}` : `height: ${f.size.height.expr}`,
          f.endRadius && `end_radius: ${f.endRadius.expr}`,
          f.hand !== 'right' && `hand: ${f.hand}`,
          ...c,
        ]);
      case 'unknown':
        throw new Error('a step of a newer version');
    }
  }

  feature(f: Feature): string {
    let value: string;
    try {
      value = f.kind === 'sketch' ? this.sketch(f) : this.value(f);
    } catch {
      return rawStep(f);
    }
    return `${q(f.id)}${f.name !== titleOf(f.id) ? ` ${str(f.name)}` : ''} = ${value}`;
  }
}

/** A step in its stored form, for what the language cannot say as a working step. */
export function rawStep(f: Feature): string {
  return `${q(f.id)} = raw(${str(JSON.stringify(f))})`;
}

export function rawParam(p: Parameter): string {
  return `param ${q(p.name)} = raw(${str(JSON.stringify(p))})`;
}

export function printFeature(doc: ModelDocument, f: Feature): string {
  return new Printer(doc).feature(f);
}

/** An axis as a setting says it, such as wheel.side(bore). */
export function printAxis(doc: ModelDocument, a: AxisRef): string {
  return new Printer(doc).axis(a);
}

export function printParam(p: Parameter): string {
  const unit = p.kind === 'length' ? ' mm' : p.kind === 'angle' ? ' rad' : '';
  const set = (n: string, v: number | undefined): string => (v === undefined ? '' : `, ${n}: ${fmt(v)}${unit}`);
  return `param ${q(p.name)} = ${p.expr}${set('min', p.min)}${set('max', p.max)}${set('step', p.step)}${p.comment !== undefined ? `, note: ${str(p.comment)}` : ''}${p.scope.kind === 'feature' ? `, scope: ${q(p.scope.featureId)}` : ''}`;
}

export function printModel(doc: ModelDocument): string {
  return `model(${str(doc.name)}${doc.displayLengthUnit !== 'mm' ? `, units: ${doc.displayLengthUnit}` : ''})`;
}

export function printVariant(doc: ModelDocument, c: Configuration): string {
  const nameOf = new Map(doc.parameters.map((p) => [p.id, p.name]));
  const lines = [
    ...Object.entries(c.parameterOverrides).filter(([id]) => nameOf.has(id)).map(([id, e]) => `${q(nameOf.get(id)!)} = ${e}`),
    ...Object.entries(c.suppressionOverrides).filter(([id]) => doc.features.some((f) => f.id === id)).map(([id, off]) => `suppress(${q(id)}${off ? '' : ', off: false'})`),
  ];
  return `${q(c.id)}${c.name !== titleOf(c.id) ? ` ${str(c.name)}` : ''} = variant${doc.activeConfigurationId === c.id ? '(active: true)' : ''} {\n${lines.map((l) => `  ${l}\n`).join('')}}`;
}
