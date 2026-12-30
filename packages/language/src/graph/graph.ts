// Dependency graph over parameters and features. Edges point from a node to what it depends on.
//
// Edge sources:
//   parameter -> parameter   names read by the expression
//   feature   -> parameter   names read by any ScalarInput of the feature
//   feature   -> feature     featureId / sketchId / seedFeatureIds references
//   feature   -> feature     body chain: a feature that reads body B depends on the last feature
//                            before it that wrote B (keeps unrelated bodies independent)
//
// Cycles are found with an iterative Tarjan SCC pass (no recursion, so large trees are safe).
// The topological order uses a binary heap keyed on document position, so it is O((V+E) log V)
// and deterministic.

import { type Diagnostic } from '../core/diagnostics';
import { ExpressionError, RESERVED_NAMES, referencedNames } from '../expr';
import type { Feature, Id, ModelDocument } from '../schema/types';
import { bodyFacts } from '../schema/kinds';

export const paramNode = (id: Id): string => `p:${id}`;
export const featureNode = (id: Id): string => `f:${id}`;

export type GraphIssueCode = 'PARSE' | 'UNKNOWN_IDENTIFIER' | 'DUPLICATE_NAME' | 'MISSING_FEATURE' | 'RESERVED_NAME' | 'NAME_IS_FUNCTION';

export interface GraphIssue extends Diagnostic {
  readonly code: GraphIssueCode;
  readonly node: string;
}

export interface Graph {
  readonly nodes: readonly string[];
  /** feature id -> (body id it reads -> feature id that last wrote that body before it) */
  readonly bodyInputs: ReadonlyMap<Id, ReadonlyMap<Id, Id>>;
  /** node -> nodes it depends on */
  readonly deps: ReadonlyMap<string, ReadonlySet<string>>;
  /** node -> nodes that depend on it */
  readonly dependents: ReadonlyMap<string, ReadonlySet<string>>;
  /** Position in the document (parameters first, then features); the stable tie-break. */
  readonly priority: ReadonlyMap<string, number>;
  readonly issues: readonly GraphIssue[];
}

/** Whether a feature creates a new body. Creation does not depend on suppression (see writesBody). */
export function createsBody(f: Feature): boolean {
  const facts = bodyFacts(f);
  if (facts) return facts.creates;
  if (f.kind === 'pattern') return f.spec.type === 'mirror' && f.spec.join === false;
  return (f.kind === 'extrude' || f.kind === 'revolve') && f.operation === 'newBody';
}

/** The body a feature writes (replaces its contents). Suppressed writers pass their input through. */
export function writesBody(f: Feature): string | undefined {
  const facts = bodyFacts(f);
  if (facts) return facts.writes;
  if (f.kind === 'pattern') return createsBody(f) ? undefined : f.target;
  if (f.kind === 'fillet' || f.kind === 'chamfer' || f.kind === 'hole' || f.kind === 'shell' || f.kind === 'boolean') return f.target;
  if ((f.kind === 'extrude' || f.kind === 'revolve') && f.operation !== 'newBody') return f.target;
  return undefined;
}

/** The bodies a feature consumes. A suppressed boolean consumes nothing. */
export function consumesBodies(f: Feature): readonly string[] {
  if (f.kind === 'boolean') return !f.suppressed ? f.tools : [];
  const facts = bodyFacts(f);
  return facts && !f.suppressed ? facts.consumes : [];
}

interface Scan {
  exprs: string[];
  featureRefs: Set<Id>;
  bodyRefs: Set<Id>;
}

/** Collects references without knowing the concrete type. Unknown fields are ignored. */
function scanFeature(node: unknown, out: Scan, key?: string): void {
  if (Array.isArray(node)) {
    for (const el of node) {
      if (typeof el === 'string' && key === 'seedFeatureIds') out.featureRefs.add(el);
      else if (typeof el === 'string' && (key === 'tools' || key === 'bodies')) out.bodyRefs.add(el);
      else scanFeature(el, out, key);
    }
    return;
  }
  if (typeof node !== 'object' || node === null) return;
  for (const [k, v] of Object.entries(node)) {
    if (k === 'expr' && typeof v === 'string') out.exprs.push(v);
    else if ((k === 'featureId' || k === 'sketchId') && typeof v === 'string') out.featureRefs.add(v);
    else if (k === 'target' && typeof v === 'string') out.bodyRefs.add(v);
    else scanFeature(v, out, k);
  }
}

/** Feature references as the scan finds them, for the inspector and the editor. */
export function featureReferences(f: Feature): { readonly exprs: readonly string[]; readonly features: readonly Id[]; readonly bodies: readonly Id[] } {
  const scan: Scan = { exprs: [], featureRefs: new Set(), bodyRefs: new Set() };
  scanFeature(f, scan);
  return { exprs: scan.exprs, features: [...scan.featureRefs], bodies: [...scan.bodyRefs] };
}

export function buildGraph(doc: ModelDocument): Graph {
  const nodes: string[] = [];
  const deps = new Map<string, Set<string>>();
  const dependents = new Map<string, Set<string>>();
  const priority = new Map<string, number>();
  const issues: GraphIssue[] = [];
  const addNode = (n: string): void => {
    if (deps.has(n)) return;
    deps.set(n, new Set());
    dependents.set(n, new Set());
    priority.set(n, nodes.length);
    nodes.push(n);
  };
  const addEdge = (from: string, to: string): void => {
    deps.get(from)!.add(to);
    dependents.get(to)!.add(from);
  };

  const nameToParam = new Map<string, Id>();
  for (const p of doc.parameters) {
    addNode(paramNode(p.id));
    if (nameToParam.has(p.name)) {
      issues.push({ code: 'DUPLICATE_NAME', node: paramNode(p.id), message: `parameter name '${p.name}' is used twice` });
    } else if (RESERVED_NAMES.has(p.name)) {
      issues.push({ code: 'RESERVED_NAME', node: paramNode(p.id), message: `'${p.name}' is reserved` });
    } else {
      nameToParam.set(p.name, p.id);
    }
  }
  for (const p of doc.parameters) {
    let names: Set<string>;
    try {
      names = referencedNames(p.expr);
    } catch (err) {
      const span = err instanceof ExpressionError ? err.span : undefined;
      issues.push({ code: 'PARSE', node: paramNode(p.id), message: (err as Error).message, span });
      continue;
    }
    for (const name of names) {
      const target = nameToParam.get(name);
      if (target === undefined) issues.push({ code: 'UNKNOWN_IDENTIFIER', node: paramNode(p.id), message: `unknown parameter '${name}'` });
      else addEdge(paramNode(p.id), paramNode(target));
    }
  }

  const featureIds = new Set<Id>();
  for (const f of doc.features) {
    addNode(featureNode(f.id));
    featureIds.add(f.id);
  }
  for (const p of doc.parameters) {
    if (p.scope.kind === 'feature' && !featureIds.has(p.scope.featureId)) {
      issues.push({ code: 'MISSING_FEATURE', node: paramNode(p.id), message: 'parameter scoped to a missing feature' });
    }
  }

  const writer = new Map<Id, Id>();
  const bodyInputs = new Map<Id, Map<Id, Id>>();
  for (const f of doc.features) {
    const node = featureNode(f.id);
    if (f.kind === 'unknown') continue;

    const scan: Scan = { exprs: [], featureRefs: new Set(), bodyRefs: new Set() };
    scanFeature(f, scan);

    for (const expr of scan.exprs) {
      let names: Set<string>;
      try {
        names = referencedNames(expr);
      } catch (err) {
        issues.push({ code: 'PARSE', node, message: (err as Error).message, span: err instanceof ExpressionError ? err.span : undefined });
        continue;
      }
      for (const name of names) {
        const target = nameToParam.get(name);
        if (target === undefined) issues.push({ code: 'UNKNOWN_IDENTIFIER', node, message: `unknown parameter '${name}'` });
        else addEdge(node, paramNode(target));
      }
    }
    for (const ref of scan.featureRefs) {
      if (!featureIds.has(ref)) issues.push({ code: 'MISSING_FEATURE', node, message: `refers to missing feature ${ref}` });
      else if (ref !== f.id) addEdge(node, featureNode(ref));
    }
    const inputs = new Map<Id, Id>();
    bodyInputs.set(f.id, inputs);
    for (const body of scan.bodyRefs) {
      const w = writer.get(body);
      if (w === undefined) continue;
      inputs.set(body, w);
      if (w !== f.id) addEdge(node, featureNode(w));
    }

    // Update writers after reading, so a feature does not depend on itself.
    const written = writesBody(f);
    if (written !== undefined) writer.set(written, f.id);
    if (createsBody(f)) writer.set(f.id, f.id);
    for (const tool of consumesBodies(f)) writer.delete(tool);
  }

  return { nodes, bodyInputs, deps, dependents, priority, issues };
}

/** Strongly connected components with more than one node, or a self-loop. Iterative Tarjan. */
export function findCycles(g: Graph): string[][] {
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];

  for (const root of g.nodes) {
    if (idx.has(root)) continue;
    // Each frame is a node and the list of its successors still to visit.
    const frames: { v: string; next: string[]; i: number }[] = [];
    const enter = (v: string): void => {
      idx.set(v, index);
      low.set(v, index);
      index++;
      stack.push(v);
      onStack.add(v);
      frames.push({ v, next: [...(g.deps.get(v) ?? [])], i: 0 });
    };
    enter(root);
    while (frames.length > 0) {
      const frame = frames[frames.length - 1]!;
      if (frame.i < frame.next.length) {
        const w = frame.next[frame.i++]!;
        if (!idx.has(w)) {
          enter(w);
        } else if (onStack.has(w)) {
          low.set(frame.v, Math.min(low.get(frame.v)!, idx.get(w)!));
        }
        continue;
      }
      frames.pop();
      if (frames.length > 0) {
        const parent = frames[frames.length - 1]!.v;
        low.set(parent, Math.min(low.get(parent)!, low.get(frame.v)!));
      }
      if (low.get(frame.v) === idx.get(frame.v)) {
        const comp: string[] = [];
        let w: string;
        do {
          w = stack.pop()!;
          onStack.delete(w);
          comp.push(w);
        } while (w !== frame.v);
        const selfLoop = comp.length === 1 && (g.deps.get(frame.v)?.has(frame.v) ?? false);
        if (comp.length > 1 || selfLoop) cycles.push(comp.reverse());
      }
    }
  }
  return cycles;
}

/** A binary min-heap of numbers. Counts comparisons, so the benchmark can check the complexity. */
export class MinHeap {
  private readonly a: number[] = [];
  comparisons = 0;

  get size(): number {
    return this.a.length;
  }

  push(x: number): void {
    const a = this.a;
    a.push(x);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      this.comparisons++;
      if (a[p]! <= a[i]!) break;
      [a[p], a[i]] = [a[i]!, a[p]!];
      i = p;
    }
  }

  pop(): number | undefined {
    const a = this.a;
    if (a.length === 0) return undefined;
    const top = a[0]!;
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length) {
          this.comparisons++;
          if (a[l]! < a[m]!) m = l;
        }
        if (r < a.length) {
          this.comparisons++;
          if (a[r]! < a[m]!) m = r;
        }
        if (m === i) break;
        [a[m], a[i]] = [a[i]!, a[m]!];
        i = m;
      }
    }
    return top;
  }
}

export interface OrderStats {
  comparisons: number;
}

/**
 * Topological order of the nodes that are not excluded (dependencies first). Ties are broken by
 * document position, so an unchanged document always gives the same order. Runs in
 * O((V + E) log V) with a binary heap.
 */
export function topologicalOrder(g: Graph, excluded: ReadonlySet<string>, stats?: OrderStats): string[] {
  const indeg = new Map<string, number>();
  for (const n of g.nodes) if (!excluded.has(n)) indeg.set(n, 0);
  for (const n of g.nodes) {
    if (excluded.has(n)) continue;
    for (const d of g.deps.get(n) ?? []) if (!excluded.has(d)) indeg.set(n, indeg.get(n)! + 1);
  }
  const heap = new MinHeap();
  const byPos = new Map<number, string>();
  for (const [n, d] of indeg) {
    if (d !== 0) continue;
    const p = g.priority.get(n)!;
    byPos.set(p, n);
    heap.push(p);
  }
  const out: string[] = [];
  for (let p = heap.pop(); p !== undefined; p = heap.pop()) {
    const n = byPos.get(p)!;
    out.push(n);
    for (const m of g.dependents.get(n) ?? []) {
      if (!indeg.has(m)) continue;
      const left = indeg.get(m)! - 1;
      indeg.set(m, left);
      if (left === 0) {
        const mp = g.priority.get(m)!;
        byPos.set(mp, m);
        heap.push(mp);
      }
    }
  }
  if (stats) stats.comparisons = heap.comparisons;
  return out;
}

/** Seeds plus everything that transitively depends on a seed. */
export function dirtyClosure(g: Graph, seeds: Iterable<string>): Set<string> {
  const dirty = new Set<string>();
  const queue = [...seeds];
  while (queue.length > 0) {
    const n = queue.pop()!;
    if (dirty.has(n)) continue;
    dirty.add(n);
    for (const m of g.dependents.get(n) ?? []) queue.push(m);
  }
  return dirty;
}

/** Everything a node transitively depends on. */
export function transitiveDeps(g: Graph, node: string): Set<string> {
  const seen = new Set<string>();
  const queue = [...(g.deps.get(node) ?? [])];
  while (queue.length > 0) {
    const n = queue.pop()!;
    if (seen.has(n)) continue;
    seen.add(n);
    for (const d of g.deps.get(n) ?? []) queue.push(d);
  }
  return seen;
}

/** The graph of a finished document, for one question after the other. Finished ones are frozen; one that is being made is read anew. */
const graphs = new WeakMap<ModelDocument, Graph>();

/** Features that depend on a feature directly (the "dependents" a delete must report). */
export function directDependents(doc: ModelDocument, featureId: Id): Id[] {
  let g = graphs.get(doc);
  if (!g) {
    g = buildGraph(doc);
    if (Object.isFrozen(doc)) graphs.set(doc, g);
  }
  const { dependents, priority } = g;
  const node = featureNode(featureId);
  return [...(dependents.get(node) ?? [])]
    .filter((n) => n.startsWith('f:'))
    .map((n) => n.slice(2))
    .sort((a, b) => (priority.get(featureNode(a))! - priority.get(featureNode(b))!));
}
