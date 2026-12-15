// Incremental regeneration over the dependency graph.
//
// Per run:
//   1. Apply the active configuration to the document.
//   2. Evaluate parameters in dependency order. Cyclic and invalid parameters are recorded.
//   3. Hash every node's definition (names and comments are excluded, so a rename does not
//      recompute). Nodes whose hash changed since the last committed run are dirty, and so
//      is everything that depends on them.
//   4. Walk features in topological order. A clean node reuses its last committed result.
//      A dirty node gets a cache key from its definition and the cache keys of its inputs.
//      A cache hit reuses the result. A miss calls the kernel.
//   5. Cancellation: isCurrent() is checked before each kernel call. A superseded run commits
//      nothing, so the next run sees the same dirty set again.
//   6. Failures: a failed feature blocks its dependents. The last fully valid result is kept
//      and returned as the viewport, next to the current result.

import {
  type Feature,
  type FeatureBase,
  type Id,
  type ModelDocument,
  type ScalarInput,
  type SketchFeature,
  type Configuration,
} from './schema.ts';
import {
  buildGraph,
  createsBody,
  dirtyClosure,
  featureNode,
  findCycles,
  type Graph,
  paramNode,
  topologicalOrder,
  writesBody,
} from './graph.ts';
import { ExpressionError, evaluate, parseExpression, type Env, type Value } from './expr.ts';
import { ANGLE, DIMENSIONLESS, dimEquals, type Dimension, formatDimension, LENGTH } from './units.ts';
import { type GeometryKernel, KernelError, type KernelOp, type OutSubshape, type ShapeToken, type SubshapeAddr, type HistoryMapping } from './kernel.ts';
import {
  DEFAULT_RESOLVE_OPTIONS,
  edgeKeyFromFaces,
  fnv1a,
  generatedFromEdgeKey,
  newFaceKey,
  type ResolveOptions,
  resolveRef,
  splitKey,
  type TrackedShape,
  type TrackedSubshape,
} from './provenance.ts';

// ---------- public types ----------

export interface BodyState {
  readonly bodyId: Id;
  readonly token: ShapeToken;
  readonly sessionId: string;
  readonly tracked: TrackedShape;
}

export interface SketchOutput {
  readonly width: number;
  readonly height: number;
  /** The four line entity ids of the rectangle, in sketch order. Used as creation labels. */
  readonly lineIds: readonly [Id, Id, Id, Id];
}

export type RefIssue = { readonly ref: string; readonly state: 'lost' | 'ambiguous'; readonly candidates?: readonly number[] };

export type FeatureState =
  | { readonly state: 'ok' }
  | { readonly state: 'error'; readonly code: string; readonly message: string; readonly span?: { readonly start: number; readonly end: number } }
  | { readonly state: 'referenceIssue'; readonly issues: readonly RefIssue[] }
  | { readonly state: 'blocked'; readonly because: readonly string[] }
  | { readonly state: 'suppressed' }
  | { readonly state: 'rolledBack' }
  | { readonly state: 'cycle'; readonly cycle: readonly string[] }
  | { readonly state: 'unsupported'; readonly kind: string };

export interface RegenStats {
  readonly dirty: number;
  readonly evaluated: number;
  readonly reused: number;
  readonly kernelCalls: number;
}

export interface RegenResult {
  readonly generation: number;
  readonly status: 'ok' | 'failed' | 'superseded';
  readonly features: ReadonlyMap<Id, FeatureState>;
  readonly paramIssues: ReadonlyMap<Id, string>;
  readonly paramValues: ReadonlyMap<string, Value>;
  readonly bodies: ReadonlyMap<Id, BodyState>;
  readonly cycles: readonly (readonly string[])[];
  readonly stats: RegenStats;
}

export interface RegenRun {
  /** This run. May contain errors. */
  readonly current: RegenResult;
  /** The most recent run that was fully valid. Null until one exists. */
  readonly viewport: RegenResult | null;
}

export interface RegenOptions {
  readonly generation: number;
  readonly isCurrent?: () => boolean;
  readonly configurationId?: Id;
  readonly resolve?: ResolveOptions;
}

// ---------- internal types ----------

interface FeatureOutput {
  readonly cacheKey: string;
  readonly bodies: ReadonlyMap<Id, BodyState>;
  readonly sketch?: SketchOutput;
}

interface Entry {
  readonly state: FeatureState;
  readonly out?: FeatureOutput;
  readonly cacheKey: string;
}

class Superseded extends Error {}

// ---------- helpers ----------

function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const keys = Object.keys(v).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`).join(',')}}`;
}

/** Feature hash without cosmetic fields, so renaming a feature does not recompute it. */
function featureDefinition(f: Feature): string {
  const { name: _name, comment: _comment, ...rest } = f as unknown as FeatureBase & Record<string, unknown>;
  void _name;
  void _comment;
  return stableStringify(rest);
}

function scalarValue(input: ScalarInput, env: Env, expected: Dimension): number {
  const v = evaluate(parseExpression(input.expr), env);
  if (v.kind !== 'num') throw new ExpressionError('TYPE', `'${input.expr}' must be a number`, { start: 0, end: input.expr.length });
  if (!dimEquals(v.dim, expected)) {
    throw new ExpressionError('UNIT_MISMATCH', `'${input.expr}' is ${formatDimension(v.dim)}, expected ${formatDimension(expected)}`, { start: 0, end: input.expr.length });
  }
  return v.value;
}

function rollbackIndex(doc: ModelDocument): number {
  if (doc.rollbackFeatureId === null) return Number.POSITIVE_INFINITY;
  const i = doc.features.findIndex((f) => f.id === doc.rollbackFeatureId);
  return i < 0 ? Number.POSITIVE_INFINITY : i;
}

/** Applies a configuration's parameter and suppression overrides. Returns a new document. */
export function applyConfiguration(doc: ModelDocument, configurationId?: Id): ModelDocument {
  const id = configurationId ?? doc.activeConfigurationId;
  const cfg: Configuration | undefined = doc.configurations.find((c) => c.id === id);
  if (!cfg) return doc;
  return {
    ...doc,
    parameters: doc.parameters.map((p) => (cfg.parameterOverrides[p.id] !== undefined ? { ...p, expr: cfg.parameterOverrides[p.id]! } : p)),
    features: doc.features.map((f) => (cfg.suppressionOverrides[f.id] !== undefined ? ({ ...f, suppressed: cfg.suppressionOverrides[f.id]! } as Feature) : f)),
  };
}

// ---------- body tracking through history ----------

function trackShape(
  featureId: Id,
  result: { faces: readonly OutSubshape[]; edges: readonly OutSubshape[]; history: readonly HistoryMapping[] },
  inputFaceKey: (index: number) => string | undefined,
  inputEdgeKey: (index: number) => string | undefined,
): TrackedShape {
  const faceKeys: (string | undefined)[] = result.faces.map(() => undefined);
  const candidates: string[][] = result.faces.map(() => []);
  const aliases = new Map<string, number>();
  const splitGroups: { inKey: string; outs: number[] }[] = [];
  const generatedFrom: Map<number, string> = new Map();

  for (const m of result.history) {
    if (m.from.kind !== 'face') continue;
    const inKey = inputFaceKey(m.from.index);
    if (inKey === undefined) continue;
    if (m.relation === 'same' && m.to.length === 1) {
      faceKeys[m.to[0]!.index] = inKey;
    } else if (m.relation === 'modified') {
      if (m.to.length === 1) candidates[m.to[0]!.index]!.push(inKey);
      else if (m.to.length > 1) splitGroups.push({ inKey, outs: m.to.map((t) => t.index) });
    }
  }
  for (const m of result.history) {
    if (m.relation !== 'generated') continue;
    const parent =
      m.from.kind === 'edge' ? inputEdgeKey(m.from.index) : inputFaceKey(m.from.index);
    if (parent === undefined) continue;
    for (const t of m.to) if (t.kind === 'face') generatedFrom.set(t.index, generatedFromEdgeKey(featureId, parent));
  }

  for (const g of splitGroups) {
    const ordered = [...g.outs].sort((a, b) => {
      const ca = result.faces[a]!.fingerprint.centroid;
      const cb = result.faces[b]!.fingerprint.centroid;
      return ca[0] - cb[0] || ca[1] - cb[1] || ca[2] - cb[2];
    });
    ordered.forEach((out, rank) => {
      faceKeys[out] = splitKey(g.inKey, rank);
    });
  }

  for (let i = 0; i < result.faces.length; i++) {
    if (faceKeys[i] !== undefined) continue;
    const keys = candidates[i]!;
    if (keys.length > 0) {
      const sorted = [...keys].sort();
      faceKeys[i] = sorted[0];
      for (const alias of sorted.slice(1)) aliases.set(alias, i);
      continue;
    }
    const gen = generatedFrom.get(i);
    if (gen !== undefined) {
      faceKeys[i] = gen;
      continue;
    }
    const origin = result.faces[i]!.origin ?? `idx${i}`;
    faceKeys[i] = newFaceKey(featureId, origin);
  }

  const items: TrackedSubshape[] = [];
  result.faces.forEach((f, i) => items.push({ kind: 'face', index: i, key: faceKeys[i]!, fingerprint: f.fingerprint }));
  result.edges.forEach((e, i) => {
    const [a, b] = e.faces ?? [];
    const key =
      a !== undefined && b !== undefined && faceKeys[a] !== undefined && faceKeys[b] !== undefined
        ? edgeKeyFromFaces(faceKeys[a]!, faceKeys[b]!)
        : `${featureId}/edge:${i}`;
    items.push({ kind: 'edge', index: i, key, fingerprint: e.fingerprint });
  });
  return { items, aliases };
}

// ---------- regenerator ----------

export class Regenerator {
  private readonly kernel: GeometryKernel;
  private readonly cache = new Map<string, Entry>();
  private prevDefs = new Map<string, string>();
  private prevEntries = new Map<Id, Entry>();
  private lastValid: RegenResult | null = null;

  constructor(kernel: GeometryKernel) {
    this.kernel = kernel;
  }

  get cacheSize(): number {
    return this.cache.size;
  }

  async regenerate(doc: ModelDocument, options: RegenOptions): Promise<RegenRun> {
    const isCurrent = options.isCurrent ?? (() => true);
    try {
      const result = await this.run(doc, options, isCurrent);
      if (result.status === 'ok') this.lastValid = result;
      return { current: result, viewport: this.lastValid };
    } catch (err) {
      if (err instanceof Superseded) {
        const empty: RegenResult = {
          generation: options.generation,
          status: 'superseded',
          features: new Map(),
          paramIssues: new Map(),
          paramValues: new Map(),
          bodies: new Map(),
          cycles: [],
          stats: { dirty: 0, evaluated: 0, reused: 0, kernelCalls: 0 },
        };
        return { current: empty, viewport: this.lastValid };
      }
      throw err;
    }
  }

  private async run(doc0: ModelDocument, options: RegenOptions, isCurrent: () => boolean): Promise<RegenResult> {
    const doc = applyConfiguration(doc0, options.configurationId);
    const graph: Graph = buildGraph(doc);
    const cycles = findCycles(graph);
    const cyclic = new Set(cycles.flat());
    const cycleOf = new Map<string, string[]>();
    for (const c of cycles) for (const n of c) cycleOf.set(n, c);

    // 1. Parameters.
    const paramIssues = new Map<Id, string>();
    const values = new Map<string, Value>(); // name -> value
    const valueById = new Map<Id, Value>();
    const paramsById = new Map(doc.parameters.map((p) => [p.id, p] as const));
    const failing = new Set<string>();
    for (const node of topologicalOrder(graph, cyclic)) {
      if (!node.startsWith('p:')) continue;
      const id = node.slice(2);
      const p = paramsById.get(id)!;
      try {
        const v = evaluate(parseExpression(p.expr), values);
        const expectDim = p.kind === 'length' ? LENGTH : p.kind === 'angle' ? ANGLE : DIMENSIONLESS;
        if (p.kind === 'boolean') {
          if (v.kind !== 'bool') throw new ExpressionError('TYPE', `${p.name} must be true or false`, { start: 0, end: 0 });
        } else {
          if (v.kind !== 'num') throw new ExpressionError('TYPE', `${p.name} must be a number`, { start: 0, end: 0 });
          if (!dimEquals(v.dim, expectDim)) {
            throw new ExpressionError('UNIT_MISMATCH', `${p.name} is ${formatDimension(v.dim)}, declared ${p.kind}`, { start: 0, end: 0 });
          }
          if ((p.min !== undefined && v.value < p.min) || (p.max !== undefined && v.value > p.max)) {
            throw new ExpressionError('TYPE', `${p.name} is outside [${p.min ?? '-inf'}, ${p.max ?? 'inf'}]`, { start: 0, end: 0 });
          }
        }
        values.set(p.name, v);
        valueById.set(id, v);
      } catch (err) {
        failing.add(node);
        paramIssues.set(id, (err as Error).message);
      }
    }
    for (const node of cyclic) {
      if (node.startsWith('p:')) {
        failing.add(node);
        paramIssues.set(node.slice(2), `cycle: ${cycleOf.get(node)!.join(' -> ')}`);
      }
    }

    const paramSig = (node: string): string => {
      const deps = [...(graph.deps.get(node) ?? [])].filter((d) => d.startsWith('p:')).sort();
      return deps
        .map((d) => {
          const p = paramsById.get(d.slice(2))!;
          const v = valueById.get(d.slice(2));
          return `${p.name}=${v ? (v.kind === 'num' ? `${v.value}@${v.dim.length},${v.dim.angle}` : `${v.value}`) : 'invalid'}`;
        })
        .join(';');
    };

    // 2. Definition hashes and dirty set.
    const defs = new Map<string, string>();
    for (const p of doc.parameters) {
      const node = paramNode(p.id);
      const v = valueById.get(p.id);
      defs.set(node, `${p.expr}|${v ? (v.kind === 'num' ? `${v.value}@${v.dim.length},${v.dim.angle}` : `${v.value}`) : 'invalid'}|${p.kind}`);
    }
    const featuresById = new Map(doc.features.map((f) => [f.id, f] as const));
    for (const f of doc.features) {
      defs.set(featureNode(f.id), `${featureDefinition(f)}|sup=${f.suppressed}|${paramSig(featureNode(f.id))}`);
    }
    const changed: string[] = [];
    for (const [node, def] of defs) if (this.prevDefs.get(node) !== def) changed.push(node);
    const dirty = dirtyClosure(graph, changed);

    // 3. Walk features in dependency order.
    const rbIndex = rollbackIndex(doc);
    const featureIndex = new Map(doc.features.map((f, i) => [f.id, i] as const));
    const entries = new Map<Id, Entry>();
    // Features on a cycle are not in the walk below. Mark them now, so their dependents are blocked.
    for (const node of cyclic) {
      if (!node.startsWith('f:')) continue;
      const cycle = cycleOf.get(node)!;
      entries.set(node.slice(2), { state: { state: 'cycle', cycle }, cacheKey: `cycle:${cycle.join(',')}` });
      failing.add(node);
    }
    const states = new Map<Id, FeatureState>();
    const bodies = new Map<Id, BodyState>();
    let evaluated = 0;
    let reused = 0;
    let kernelCalls = 0;
    const resolveOpts = options.resolve ?? DEFAULT_RESOLVE_OPTIONS;

    for (const node of topologicalOrder(graph, cyclic)) {
      if (!node.startsWith('f:')) continue;
      const id = node.slice(2);
      const f = featuresById.get(id)!;
      const idx = featureIndex.get(id)!;

      if (idx > rbIndex) {
        entries.set(id, { state: { state: 'rolledBack' }, cacheKey: '' });
        continue;
      }
      // Direct dependencies only: a failure propagates one edge at a time, so a blocked
      // feature is reported with the node that blocked it.
      const blockers = [...(graph.deps.get(node) ?? [])].filter((d) => failing.has(d));
      if (!f.suppressed && blockers.length > 0) {
        entries.set(id, { state: { state: 'blocked', because: blockers }, cacheKey: `blocked:${blockers.join(',')}` });
        failing.add(node);
        continue;
      }

      // Cache key from the definition and the cache keys of direct feature inputs.
      const featureDeps = [...(graph.deps.get(node) ?? [])].filter((d) => d.startsWith('f:')).sort();
      const depKeys = featureDeps.map((d) => entries.get(d.slice(2))?.cacheKey ?? '?').join(',');
      const cacheKey = `${fnv1a(`${defs.get(node)}|${depKeys}|${this.kernel.sessionId}`)}`;

      if (!dirty.has(node) && this.prevEntries.has(id)) {
        const prev = this.prevEntries.get(id)!;
        entries.set(id, prev);
        reused++;
        if (isFailing(prev.state)) failing.add(node);
        continue;
      }
      const hit = this.cache.get(cacheKey);
      if (hit) {
        entries.set(id, hit);
        reused++;
        if (isFailing(hit.state)) failing.add(node);
        continue;
      }

      evaluated++;
      const entry = await this.evaluateFeature(doc, graph, f, entries, valueById, cacheKey, resolveOpts, isCurrent, () => {
        kernelCalls++;
      });
      this.cache.set(cacheKey, entry);
      entries.set(id, entry);
      if (isFailing(entry.state)) failing.add(node);
    }

    // 4. Bodies visible at the end of the active tree.
    const finalWriters = new Map<Id, Id>();
    for (const f of doc.features) {
      if (featureIndex.get(f.id)! > rbIndex) break;
      if (f.kind === 'unknown') continue;
      const written = writesBody(f);
      if (written !== undefined) finalWriters.set(written, f.id);
      if (createsBody(f)) finalWriters.set(f.id, f.id);
      if (f.kind === 'boolean') for (const t of f.tools) finalWriters.delete(t);
    }
    for (const [body, writer] of finalWriters) {
      const out = entries.get(writer)?.out;
      const b = out?.bodies.get(body);
      if (b) bodies.set(body, b);
    }

    for (const [id, e] of entries) states.set(id, e.state);
    const anyFailing = [...states.values()].some((s) => isFailing(s)) || paramIssues.size > 0;
    const result: RegenResult = {
      generation: options.generation,
      status: anyFailing ? 'failed' : 'ok',
      features: states,
      paramIssues,
      paramValues: values,
      bodies,
      cycles,
      stats: { dirty: dirty.size, evaluated, reused, kernelCalls },
    };

    // 5. Commit only if this run was not superseded (checked inside evaluateFeature).
    this.prevDefs = defs;
    this.prevEntries = entries;
    return result;
  }

  private async evaluateFeature(
    doc: ModelDocument,
    graph: Graph,
    f: Feature,
    entries: Map<Id, Entry>,
    valueById: Map<Id, Value>,
    cacheKey: string,
    resolveOpts: ResolveOptions,
    isCurrent: () => boolean,
    countKernel: () => void,
  ): Promise<Entry> {
    void valueById;
    const env = new Map<string, Value>();
    for (const p of doc.parameters) {
      const v = valueById.get(p.id);
      if (v) env.set(p.name, v);
    }
    const fail = (code: string, message: string, span?: { start: number; end: number }): Entry => ({
      state: { state: 'error', code, message, span },
      cacheKey,
    });
    const ok = (out: FeatureOutput): Entry => ({ state: { state: 'ok' }, out, cacheKey });
    const kernelRun = async (op: KernelOp, inputs: ShapeToken[]) => {
      if (!isCurrent()) throw new Superseded();
      countKernel();
      return this.kernel.run(op, inputs);
    };
    const inputBody = (bodyId: Id): BodyState | undefined => {
      const writer = graph.bodyInputs.get(f.id)?.get(bodyId);
      if (writer === undefined) return undefined;
      return entries.get(writer)?.out?.bodies.get(bodyId);
    };

    try {
      if (f.kind === 'unknown') {
        return { state: { state: 'unsupported', kind: f.originalKind }, cacheKey };
      }
      if (f.kind === 'sketch') return ok({ cacheKey, bodies: new Map(), sketch: sketchOutput(f, env) });
      if (f.kind === 'referencePlane') return ok({ cacheKey, bodies: new Map() });

      if (f.kind === 'extrude' && f.operation === 'newBody' && f.extent.kind === 'blind') {
        if (f.profiles.length !== 1) return fail('BAD_PROFILE', 'extrude needs exactly one profile in this build');
        const sketchEntry = entries.get(f.profiles[0]!.sketchId)?.out?.sketch;
        if (!sketchEntry) return fail('BAD_PROFILE', 'profile sketch is not available');
        const depth = scalarValue(f.extent.distance, env, LENGTH);
        const result = await kernelRun(
          {
            op: 'extrudeRect',
            width: sketchEntry.width,
            height: sketchEntry.height,
            depth,
            sideOrigins: sketchEntry.lineIds.map((l) => `lat:${l}`) as [string, string, string, string],
          },
          [],
        );
        const body: BodyState = {
          bodyId: f.id,
          token: result.shape,
          sessionId: this.kernel.sessionId,
          tracked: trackShape(f.id, result, () => undefined, () => undefined),
        };
        return ok({ cacheKey, bodies: new Map([[f.id, body]]) });
      }

      if (f.kind === 'fillet' || f.kind === 'chamfer') {
        const input = inputBody(f.target);
        if (!input) return fail('NO_TARGET_BODY', `body ${f.target} is not available`);
        const size = scalarValue(f.kind === 'fillet' ? f.radius : f.distance, env, LENGTH);
        const addrs: SubshapeAddr[] = [];
        const issues: RefIssue[] = [];
        for (const ref of f.edges) {
          const r = resolveRef(ref, input.tracked, resolveOpts);
          if (r.state === 'resolved') for (const t of r.targets) addrs.push({ input: 0, kind: 'edge', index: t });
          else if (r.state === 'ambiguous') issues.push({ ref: ref.key, state: 'ambiguous', candidates: r.candidates });
          else issues.push({ ref: ref.key, state: 'lost' });
        }
        if (issues.length) return { state: { state: 'referenceIssue', issues }, cacheKey };
        const result = await kernelRun(
          f.kind === 'fillet' ? { op: 'fillet', radius: size, edges: addrs } : { op: 'chamfer', distance: size, edges: addrs },
          [input.token],
        );
        const body: BodyState = {
          bodyId: f.target,
          token: result.shape,
          sessionId: this.kernel.sessionId,
          tracked: trackShape(
            f.id,
            result,
            (i) => input.tracked.items.find((t) => t.kind === 'face' && t.index === i)?.key,
            (i) => input.tracked.items.find((t) => t.kind === 'edge' && t.index === i)?.key,
          ),
        };
        return ok({ cacheKey, bodies: new Map([[f.target, body]]) });
      }

      if (f.suppressed) {
        // A suppressed writer passes its input body through unchanged.
        const map = new Map<Id, BodyState>();
        const target = writesBody(f);
        if (target !== undefined) {
          const pass = inputBody(target);
          if (pass) map.set(target, pass);
        }
        return ok({ cacheKey, bodies: map });
      }

      return { state: { state: 'unsupported', kind: f.kind }, cacheKey };
    } catch (err) {
      if (err instanceof Superseded) throw err;
      if (err instanceof ExpressionError) return fail(`EXPR_${err.code}`, err.message, err.span);
      if (err instanceof KernelError) return fail('KERNEL_FAILED', err.message);
      throw err;
    }
  }
}

function isFailing(s: FeatureState): boolean {
  return s.state === 'error' || s.state === 'referenceIssue' || s.state === 'cycle' || s.state === 'unsupported' || s.state === 'blocked';
}

function sketchOutput(f: SketchFeature, env: Env): SketchOutput {
  const lines = f.entities.filter((e): e is Extract<SketchFeature['entities'][number], { kind: 'line' }> => e.kind === 'line');
  if (f.plane.kind !== 'origin' || f.plane.plane !== 'XY') throw new ExpressionError('TYPE', 'only the XY origin plane is supported in P0-08', { start: 0, end: 0 });
  if (lines.length !== 4) throw new ExpressionError('TYPE', 'the rectangle sketch needs exactly four lines', { start: 0, end: 0 });
  const enabled = f.constraints.filter((c) => c.enabled).map((c) => c.constraint);
  const hd = enabled.find((c) => c.kind === 'horizontalDistance');
  const vd = enabled.find((c) => c.kind === 'verticalDistance');
  if (!hd || !vd || hd.kind !== 'horizontalDistance' || vd.kind !== 'verticalDistance') {
    throw new ExpressionError('TYPE', 'the rectangle needs a horizontal and a vertical distance', { start: 0, end: 0 });
  }
  const width = scalarValue(hd.value, env, LENGTH);
  const height = scalarValue(vd.value, env, LENGTH);
  return { width, height, lineIds: [lines[0]!.id, lines[1]!.id, lines[2]!.id, lines[3]!.id] };
}
