import { settleRules } from './rules';
import type { ThreadDrawing } from './thread-drawing';
// Incremental regeneration over the dependency graph.
//
// Per run:
//   1. Apply the active configuration. Evaluate parameters in dependency order (one env per run).
//   2. Hash every node's definition. Names and comments are excluded, so a rename does not
//      recompute. Nodes whose hash changed since the last committed run are dirty, and so is
//      everything downstream of them.
//   3. Walk features in topological order (heap-based). A clean node reuses its committed entry.
//      A dirty node gets a SHA-256 cache key over its definition, its inputs' cache keys and the
//      kernel session. A cache hit reuses the entry. A miss runs the evaluator.
//   4. Supersession: isCurrent() is checked before every kernel and solver call, and once more
//      before commit. A superseded run commits nothing, so the next run sees the same dirty set.
//   5. Failures: an unavailable node (error, blocked, unsupported, cycle, rolled back, or a
//      suppressed feature with no output) blocks its direct dependents. The last fully valid run
//      is kept as the viewport, next to the current run.
//   6. Tokens: the cache, the committed run, the viewport and the current run each hold the
//      tokens of their entries. Unheld tokens are released to the kernel at the end of the run.

import { canonicalJson } from '../core/canonical';
import { sha256Hex } from '../core/sha256';
import { buildGraph, createsBody, dirtyClosure, type Feature, featureNode, findCycles, type Graph, type Id, type ModelDocument, type Parameter, paramNode, type PlaneFrame, topologicalOrder, type Value, writesBody } from '@cad/language';
import { isKernelFailure, type BlobSource, type GeometryKernel, type KernelOp, type KernelResult, type ShapeToken } from '../contracts/kernel';
import type { SketchSolver, SolveOptions, SolveRequest, SolveResult } from '../contracts/solver';
import { DEFAULT_RESOLVE_OPTIONS, type ResolveOptions } from '../provenance/provenance';
import { applyConfiguration } from './configuration';
import { LruCache, TokenLedger } from './cache';
import { type EvalContext, type FeatureOutput, type Outcome, TRANSIENT_FEATURE_CODES, toState } from './step-context';
import { evaluateActive, passThrough } from './features';
import { evaluateParameters, type ParameterValues } from './parameter-values';
import type { BodyState, FeatureState, RegenResult, RegenRun, SketchOutput } from './types';
import type { HelixCurve } from './kinds/helix';

export interface RegenOptions {
  readonly generation: number;
  readonly isCurrent?: () => boolean;
  readonly configurationId?: Id;
  readonly resolve?: ResolveOptions;
  /** A preview: computed and returned, but the committed state and the viewport do not change. */
  readonly dryRun?: boolean;
  /** The stored bytes of imported files, by SHA-256. Without it an import fails with BLOB_MISSING. */
  readonly blobs?: BlobSource;
}

const NO_BLOBS: BlobSource = async () => undefined;

export interface RegeneratorDeps {
  readonly kernel: GeometryKernel;
  readonly solver: SketchSolver;
  /** Maximum number of cached feature results. Older results are evicted and their tokens freed. Without it, the limit follows the size of the design. */
  readonly cacheLimit?: number;
  /** The stored bytes of imported files, for every regeneration of this engine. A regeneration's own option overrides it. */
  readonly blobs?: BlobSource;
}

/** One feature's result. `tokens` are the kernel tokens its bodies hold. */
interface Entry {
  readonly cacheKey: string;
  readonly state: FeatureState;
  readonly out?: FeatureOutput;
  readonly tokens: readonly ShapeToken[];
  /**
   * True when the result depends on the moment: a transient failure, or an input that is volatile. Volatile results
   * are neither remembered nor reused, so the same values are tried again when they come round.
   */
  readonly volatile: boolean;
}

/** How often a running solve checks whether a newer run has replaced it. */
const SUPERSEDE_POLL_MS = 10;

class Superseded extends Error {
  constructor() {
    super('superseded');
    this.name = 'Superseded';
  }
}

/** The kernel session changed under a run. Every token of the run is stale. */
class SessionChanged extends Error {
  constructor() {
    super('kernel session changed');
    this.name = 'SessionChanged';
  }
}

/**
 * Results kept without a limit of one's own: at least this many, and for a large design a few versions of all its steps. With fewer than
 * one version, going back to what was there a moment ago would build it again.
 */
const LEAST_CACHED = 64;
const VERSIONS_CACHED = 3;
const MAX_SESSION_RETRIES = 3;

function makeEntry(cacheKey: string, state: FeatureState, out?: FeatureOutput, volatile = false): Entry {
  const tokens = out ? [...new Set([...out.bodies.values()].map((b) => b.token))] : [];
  return { cacheKey, state, out, tokens, volatile };
}

/** A failure that came from the moment (see TRANSIENT_FEATURE_CODES), not from the values. */
function isTransient(s: FeatureState): boolean {
  return s.state === 'error' && TRANSIENT_FEATURE_CODES.has(s.code);
}

/** Whether a node with this entry blocks its dependents. */
function makesUnavailable(e: Entry): boolean {
  switch (e.state.state) {
    case 'ok':
      return false;
    case 'suppressed':
      return e.out === undefined;
    default:
      return true;
  }
}

function isFailing(s: FeatureState): boolean {
  return s.state === 'error' || s.state === 'referenceIssue' || s.state === 'cycle' || s.state === 'unsupported' || s.state === 'blocked';
}

function rollbackIndex(doc: ModelDocument): number {
  if (doc.rollbackFeatureId === null) return Number.POSITIVE_INFINITY;
  const i = doc.features.findIndex((f) => f.id === doc.rollbackFeatureId);
  return i < 0 ? Number.POSITIVE_INFINITY : i;
}

/** Feature definition without cosmetic fields, so renaming a feature does not recompute it. */
function featureDefinition(f: Feature): Record<string, unknown> {
  const { name: _name, comment: _comment, ...rest } = f as Feature & { name: string; comment?: string };
  void _name;
  void _comment;
  // P3-03b: where a size's label sits is presentation. Leaving it out keeps a label-only change from rebuilding the sketch
  // or anything that depends on it.
  if (f.kind === 'sketch') {
    const constraints = f.constraints.map((c) => {
      const { labelOffset: _label, ...kept } = c;
      void _label;
      return kept;
    });
    return { ...rest, constraints } as Record<string, unknown>;
  }
  return rest as Record<string, unknown>;
}

function parameterDefinition(p: Parameter): Record<string, unknown> {
  const { name: _name, comment: _comment, ...rest } = p;
  void _name;
  void _comment;
  return rest as Record<string, unknown>;
}

function valueSignature(v: Value | undefined): unknown {
  if (v === undefined) return null;
  return v.kind === 'bool' ? { b: v.value } : { n: v.value, dim: v.dim };
}

export class Regenerator {
  private readonly kernel: GeometryKernel;
  private readonly solver: SketchSolver;
  private readonly blobs: BlobSource | undefined;
  private readonly ledger = new TokenLedger();
  private readonly cache: LruCache<string, Entry>;
  /** Whether the limit of the cache follows the size of the design. */
  private readonly follows: boolean;
  private prevDefs = new Map<string, string>();
  /** Committed entries by feature id, and the same entries as a list for holder accounting. */
  private committed = new Map<Id, Entry>();
  private committedList: Entry[] = [];
  /**
   * The sketch request of each feature at its last run, preview or commit (P3-03b). A size placed in an open sketch is
   * compared with this, so the change is seen while the sketch is only previewed, and a new sketch (not committed yet) has
   * a previous request after its first run.
   */
  private lastRequest = new Map<Id, SolveRequest>();
  private viewportEntries: Entry[] = [];
  private viewport: RegenResult | null = null;
  private currentEntries: Entry[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  /** The kernel session the committed state belongs to. null before the first run. */
  private session: string | null = null;
  private releaseFailures = 0;

  constructor(deps: RegeneratorDeps) {
    this.kernel = deps.kernel;
    this.solver = deps.solver;
    this.follows = deps.cacheLimit === undefined;
    this.cache = new LruCache<string, Entry>(deps.cacheLimit ?? LEAST_CACHED, (e) => this.ledger.release(e.tokens));
    this.blobs = deps.blobs;
  }

  /** Feature results currently cached. */
  get cacheSize(): number {
    return this.cache.size;
  }

  /** Kernel tokens currently held by some holder. */
  get liveTokens(): number {
    return this.ledger.held;
  }

  /** Tokens waiting to be released to the kernel at the next flush. */
  get pendingReleases(): number {
    return this.ledger.pending;
  }

  /** Releases that the kernel refused. Each token is dropped after one attempt. */
  get failedReleases(): number {
    return this.releaseFailures;
  }

  /** Runs are serialised: a second call waits for the first to finish. */
  regenerate(doc: ModelDocument, options: RegenOptions): Promise<RegenRun> {
    const job = this.queue.then(() => this.runOnce(doc, options));
    this.queue = job.catch(() => undefined);
    return job;
  }

  /** Releases every holder's tokens and flushes the kernel. The kernel itself is not disposed. */
  async dispose(): Promise<void> {
    await this.queue;
    this.cache.clear();
    this.swap(this.committedList, []);
    this.swap(this.viewportEntries, []);
    this.swap(this.currentEntries, []);
    this.committed = new Map();
    this.committedList = [];
    this.lastRequest = new Map();
    this.viewportEntries = [];
    this.viewport = null;
    this.currentEntries = [];
    this.prevDefs = new Map();
    await this.flushReleases();
  }

  private async runOnce(doc: ModelDocument, options: RegenOptions): Promise<RegenRun> {
    const isCurrent = options.isCurrent ?? (() => true);
    const dryRun = options.dryRun ?? false;
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.run(doc, options, isCurrent, dryRun);
      } catch (err) {
        if (err instanceof SessionChanged && attempt < MAX_SESSION_RETRIES) {
          // The session that issued the tokens is gone. Forget them and run again on the new one. Tokens of the
          // session that is running now are not stale: they are released into it.
          this.forgetSession();
          await this.flushReleases();
          continue;
        }
        if (!(err instanceof Superseded) && !(err instanceof SessionChanged)) throw err;
        if (err instanceof SessionChanged) this.forgetSession();
        break;
      }
    }
    this.swap(this.currentEntries, []);
    this.currentEntries = [];
    await this.flushReleases();
    const empty: RegenResult = {
      generation: options.generation,
      status: 'superseded',
      dryRun,
      features: new Map(),
      outputs: new Map(),
      paramIssues: new Map(),
      paramValues: new Map(),
      graphIssues: [],
      bodies: new Map(),
      sketches: new Map(),
      planes: new Map(),
      helices: new Map(),
      threads: new Map(),
      cycles: [],
      stats: { dirty: 0, evaluated: 0, reused: 0, kernelCalls: 0, solverCalls: 0, recomputed: [] },
    };
    return { current: empty, viewport: this.viewport };
  }

  /** Drops every holder's entries. Tokens are forgotten, not released: their session is gone. */
  private abandonAll(liveSession?: string): void {
    this.cache.clear();
    this.committed = new Map();
    this.committedList = [];
    this.lastRequest = new Map();
    this.viewportEntries = [];
    this.viewport = null;
    this.currentEntries = [];
    this.prevDefs = new Map();
    this.ledger.abandon(liveSession ? (t) => t.startsWith(`${liveSession}:`) : undefined);
  }

  private forgetSession(): void {
    this.abandonAll(this.kernel.sessionId);
    this.session = null;
  }

  private async flushReleases(): Promise<void> {
    const r = await this.ledger.flush(this.kernel);
    this.releaseFailures += r.failed.length;
  }

  /** Replaces a holder's entries: retain the new ones first, then release the old ones. */
  private swap(old: readonly Entry[], next: readonly Entry[]): void {
    for (const e of next) this.ledger.retain(e.tokens);
    for (const e of old) this.ledger.release(e.tokens);
  }

  private remember(key: string, entry: Entry): void {
    if (this.cache.get(key) === entry) return;
    this.ledger.retain(entry.tokens);
    this.cache.set(key, entry);
  }

  private definitions(doc: ModelDocument, graph: Graph, pv: ParameterValues): Map<string, string> {
    const defs = new Map<string, string>();
    for (const p of doc.parameters) {
      const issue = pv.issues.get(p.id);
      defs.set(
        paramNode(p.id),
        sha256Hex(
          canonicalJson({
            def: parameterDefinition(p),
            value: valueSignature(pv.byId.get(p.id)),
            issue: issue ? issue.code : null,
          }),
        ),
      );
    }
    for (const f of doc.features) {
      const node = featureNode(f.id);
      const deps = [...(graph.deps.get(node) ?? [])].sort();
      const params = deps
        .filter((d) => d.startsWith('p:'))
        .map((d) => ({ id: d.slice(2), value: valueSignature(pv.byId.get(d.slice(2))), issue: pv.issues.get(d.slice(2))?.code ?? null }));
      defs.set(node, sha256Hex(canonicalJson({ def: featureDefinition(f), deps, params })));
    }
    return defs;
  }

  private async run(doc0: ModelDocument, options: RegenOptions, isCurrent: () => boolean, dryRun: boolean): Promise<RegenRun> {
    // A new kernel session makes every earlier result stale. Nothing from the old session is reused.
    const session = this.kernel.sessionId;
    if (this.session !== null && this.session !== session) this.abandonAll();
    this.session = session;
    const doc = applyConfiguration(doc0, options.configurationId);
    const resolve = options.resolve ?? DEFAULT_RESOLVE_OPTIONS;
    // It only grows: a question about the first few steps of a design must not cost what is known of the rest.
    if (this.follows) this.cache.makeRoom(VERSIONS_CACHED * doc.features.length);
    const graph = buildGraph(doc);
    const cycles = findCycles(graph);
    const cyclic = new Set(cycles.flat());
    const cycleOf = new Map<string, string[]>();
    for (const c of cycles) for (const n of c) cycleOf.set(n, c);

    // 1. Parameters.
    const pv = evaluateParameters(doc, graph, cyclic, cycleOf);

    // 2. Definitions and dirty set.
    const defs = this.definitions(doc, graph, pv);
    const changed: string[] = [];
    for (const [node, h] of defs) if (this.prevDefs.get(node) !== h) changed.push(node);
    const dirty = dirtyClosure(graph, changed);

    // 3. Features in dependency order.
    const featuresById = new Map(doc.features.map((f) => [f.id, f] as const));
    const featureIndex = new Map(doc.features.map((f, i) => [f.id, i] as const));
    const rbIndex = rollbackIndex(doc);
    const entries = new Map<Id, Entry>();
    const unavailable = new Set<string>(pv.failing);
    for (const node of cyclic) {
      if (!node.startsWith('f:')) continue;
      const cycle = cycleOf.get(node) ?? [node];
      entries.set(node.slice(2), makeEntry(`cycle:${cycle.join(',')}`, { state: 'cycle', cycle }));
      unavailable.add(node);
    }

    const counters = { kernelCalls: 0, solverCalls: 0 };
    const recomputed: Id[] = [];
    let reused = 0;

    for (const node of topologicalOrder(graph, cyclic)) {
      if (!node.startsWith('f:')) continue;
      const id = node.slice(2);
      const f = featuresById.get(id);
      if (!f) continue;

      if (featureIndex.get(id)! > rbIndex) {
        const e = makeEntry('rolled-back', { state: 'rolledBack' });
        entries.set(id, e);
        unavailable.add(node);
        continue;
      }

      const deps = [...(graph.deps.get(node) ?? [])].sort();
      // A suppressed step does nothing and hands its body on, so only that body matters to it. Its own sketch may be suppressed too.
      const passes = f.suppressed ? writesBody(f) : undefined;
      const passesFrom = passes === undefined ? undefined : graph.bodyInputs.get(id)?.get(passes);
      const blockers = (passesFrom === undefined ? deps : deps.filter((d) => d === featureNode(passesFrom))).filter((d) => unavailable.has(d));
      // An input's key includes whether it is available, so a blocked or rolled-back input
      // changes the key of everything downstream of it.
      const depKeys = deps
        .filter((d) => d.startsWith('f:'))
        .map((d) => {
          const e = entries.get(d.slice(2));
          return e ? `${e.cacheKey}|${makesUnavailable(e) ? 'unavailable' : 'available'}` : 'missing';
        });
      const cacheKey = sha256Hex(canonicalJson({ def: defs.get(node), depKeys, session }));
      // An input that is volatile makes this node volatile too: its result is only as good as that input's moment.
      const volatileInput = deps.some((d) => d.startsWith('f:') && entries.get(d.slice(2))?.volatile === true);

      let entry: Entry;
      if (blockers.length > 0) {
        entry = f.suppressed
          ? makeEntry(cacheKey, { state: 'suppressed' }, undefined, volatileInput)
          : makeEntry(cacheKey, { state: 'blocked', because: blockers }, undefined, volatileInput);
      } else if (!volatileInput && this.committed.get(id)?.cacheKey === cacheKey && !this.committed.get(id)!.volatile) {
        // Same content address as the committed entry: the same result, nothing to recompute.
        entry = this.committed.get(id)!;
        reused++;
      } else if (!volatileInput && this.cache.get(cacheKey) !== undefined) {
        entry = this.cache.get(cacheKey)!;
        reused++;
      } else {
        const fresh = await this.evaluate(f, cacheKey, session, doc, graph, entries, pv, isCurrent, counters, resolve, options.blobs ?? this.blobs ?? NO_BLOBS);
        entry = volatileInput || isTransient(fresh.state) ? { ...fresh, volatile: true } : fresh;
        recomputed.push(id);
        if (!entry.volatile) this.remember(cacheKey, entry);
      }
      entries.set(id, entry);
      if (makesUnavailable(entry)) unavailable.add(node);
    }

    // 4. Bodies visible at the end of the active tree.
    const finalWriters = new Map<Id, Id>();
    for (const f of doc.features) {
      if (featureIndex.get(f.id)! > rbIndex) break;
      if (f.kind === 'unknown') continue;
      // A combine that was refused or is blocked changed nothing: the bodies it would have consumed or written stay as they were.
      if (f.kind === 'boolean' && entries.get(f.id)?.out === undefined) continue;
      const written = writesBody(f);
      if (written !== undefined) finalWriters.set(written, f.id);
      if (createsBody(f)) finalWriters.set(f.id, f.id);
      if (f.kind === 'boolean' && !f.keepTools) for (const t of f.tools) finalWriters.delete(t);
      // A delete that failed or is blocked removed nothing, as a refused combine changes nothing.
      if (f.kind === 'deleteBody' && !f.suppressed && entries.get(f.id)?.out !== undefined) for (const b of f.bodies) finalWriters.delete(b);
    }
    const bodies = new Map<Id, BodyState>();
    for (const [body, writer] of finalWriters) {
      const b = entries.get(writer)?.out?.bodies.get(body);
      if (b) bodies.set(body, b);
    }

    const states = new Map<Id, FeatureState>();
    const outputs = new Map<Id, { bodies: Id[] }>();
    const sketches = new Map<Id, SketchOutput>();
    const planes = new Map<Id, PlaneFrame>();
    const helices = new Map<Id, HelixCurve>();
    const threads = new Map<Id, ThreadDrawing>();
    for (const [id, e] of entries) {
      states.set(id, e.state);
      if (e.out) {
        outputs.set(id, { bodies: [...e.out.bodies.keys()] });
        if (e.out.sketch) sketches.set(id, e.out.sketch);
        if (e.out.frame) planes.set(id, e.out.frame);
        if (e.out.helix) helices.set(id, e.out.helix);
        if (e.out.thread) threads.set(id, e.out.thread);
      }
    }
    const paramIssues = new Map(pv.issues);
    const anyFailing = [...states.values()].some(isFailing) || paramIssues.size > 0;
    const stats = {
      dirty: dirty.size,
      evaluated: recomputed.length,
      reused,
      kernelCalls: counters.kernelCalls,
      solverCalls: counters.solverCalls,
      recomputed,
    };
    const result: RegenResult = {
      generation: options.generation,
      status: anyFailing ? 'failed' : 'ok',
      dryRun,
      features: states,
      outputs,
      paramIssues,
      paramValues: pv.byId,
      graphIssues: graph.issues,
      bodies,
      sketches,
      planes,
      helices,
      threads,
      cycles,
      stats,
    };

    // 5. Commit. The last check is the supersession gate: a superseded run changes nothing.
    if (!isCurrent()) throw new Superseded();
    if (this.kernel.sessionId !== session) throw new SessionChanged();
    const currentList = [...entries.values()];
    this.swap(this.currentEntries, currentList);
    this.currentEntries = currentList;
    const requests = new Map<Id, SolveRequest>();
    for (const [id, e] of entries) if (e.out?.sketch?.request) requests.set(id, e.out.sketch.request);
    this.lastRequest = requests;
    if (!dryRun) {
      const committedList = [...entries.values()];
      this.swap(this.committedList, committedList);
      this.committedList = committedList;
      this.committed = entries;
      this.prevDefs = defs;
      if (result.status === 'ok') {
        this.swap(this.viewportEntries, currentList);
        this.viewportEntries = currentList;
        this.viewport = result;
      }
    }
    await this.flushReleases();
    return { current: result, viewport: this.viewport };
  }

  /**
   * One solver call that is cancelled when the run is superseded. A planegcs call cannot be interrupted, but the solver
   * client restarts its worker on abort, so the run ends here and the newer run is not kept waiting behind this one.
   */
  private async solveUntilSuperseded(req: SolveRequest, changed: readonly Id[] | undefined, isCurrent: () => boolean): Promise<SolveResult> {
    const controller = new AbortController();
    const timer = setInterval(() => {
      if (!isCurrent()) controller.abort();
    }, SUPERSEDE_POLL_MS);
    try {
      const options: SolveOptions = changed ? { signal: controller.signal, changed } : { signal: controller.signal };
      const r = await this.solver.solve(req, options);
      if (controller.signal.aborted) throw new Superseded();
      return r;
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) throw new Superseded();
      throw err;
    } finally {
      clearInterval(timer);
    }
  }

  private async evaluate(
    f: Feature,
    cacheKey: string,
    session: string,
    doc: ModelDocument,
    graph: Graph,
    entries: Map<Id, Entry>,
    pv: ParameterValues,
    isCurrent: () => boolean,
    counters: { kernelCalls: number; solverCalls: number },
    resolve: ResolveOptions,
    blobs: BlobSource,
  ): Promise<Entry> {
    const made: ShapeToken[] = [];
    const checkSession = (): void => {
      if (this.kernel.sessionId !== session) throw new SessionChanged();
    };
    const ctx: EvalContext = {
      doc,
      blobs,
      features: new Map(doc.features.map((x) => [x.id, settleRules(x, pv.env)] as const)),
      values: pv.env,
      resolve,
      sessionId: session,
      kernel: async (op: KernelOp, inputs: readonly ShapeToken[]): Promise<KernelResult> => {
        if (!isCurrent()) throw new Superseded();
        checkSession();
        counters.kernelCalls++;
        let r: KernelResult;
        try {
          r = await this.kernel.run(op, inputs);
        } catch (err) {
          // A worker that stopped during this call is replaced by the kernel client. Its session has changed,
          // so the run is retried on the new one, not reported as a failed feature.
          if (isKernelFailure(err) && err.code === 'WORKER_CRASHED' && this.kernel.sessionId !== session) throw new SessionChanged();
          throw err;
        }
        // The token is recorded before the session check: a stale result still has to be freed.
        made.push(r.shape);
        checkSession();
        return r;
      },
      solve: async (req: SolveRequest, options?: SolveOptions): Promise<SolveResult> => {
        if (!isCurrent()) throw new Superseded();
        checkSession();
        counters.solverCalls++;
        const r = await this.solveUntilSuperseded(req, options?.changed, isCurrent);
        checkSession();
        return r;
      },
      previousSolve: (featureId: Id): SolveRequest | undefined => this.lastRequest.get(featureId),
      sizesAreNew: true,
      bodyFor: (bodyId: Id): BodyState | undefined => {
        const writer = graph.bodyInputs.get(f.id)?.get(bodyId);
        if (writer !== undefined) return entries.get(writer)?.out?.bodies.get(bodyId);
        // A feature that writes or reads no body (a reference plane that turns about an edge) sees the body as the last
        // feature before it left it.
        const at = doc.features.findIndex((g) => g.id === f.id);
        for (let i = (at < 0 ? doc.features.length : at) - 1; i >= 0; i--) {
          const prior = doc.features[i]!;
          // A delete part before this feature removed the body: an earlier writer does not bring it back.
          if (prior.kind === 'deleteBody' && !prior.suppressed && prior.bodies.includes(bodyId) && entries.get(prior.id)?.out !== undefined) return undefined;
          const body = entries.get(prior.id)?.out?.bodies.get(bodyId);
          if (body) return body;
        }
        return undefined;
      },
      upstream: (featureId: Id): FeatureOutput | undefined => entries.get(featureId)?.out,
    };

    // Every token this evaluation made is freed unless the returned entry keeps it. The `finally`
    // covers every exit: a result, a failure state, supersession and session change.
    let kept: readonly ShapeToken[] = [];
    try {
      let entry: Entry;
      try {
        if (f.suppressed) {
          const out = passThrough(f, ctx);
          entry = makeEntry(cacheKey, { state: 'suppressed' }, out);
        } else {
          const outcome: Outcome = await evaluateActive(settleRules(f, pv.env), ctx);
          entry = makeEntry(cacheKey, outcome.state, outcome.out);
        }
      } catch (err) {
        if (err instanceof Superseded || err instanceof SessionChanged) throw err;
        entry = makeEntry(cacheKey, toState(err));
      }
      kept = entry.tokens;
      return entry;
    } finally {
      this.orphan(made, kept);
    }
  }

  /** Tokens made during an evaluation that did not end up in the entry are freed at the next flush. */
  private orphan(made: readonly ShapeToken[], kept: readonly ShapeToken[]): void {
    const keep = new Set(kept);
    for (const t of made) if (!keep.has(t)) this.ledger.orphan(t);
  }
}
