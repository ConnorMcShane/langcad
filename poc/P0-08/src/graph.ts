// Dependency graph over parameters and features. Edges point from a node to what it
// depends on. Cycles are detected with Tarjan's SCC algorithm. Dirty marking walks the
// reverse edges.
//
// Edge sources:
//   parameter -> parameter   (names read by the expression)
//   feature   -> parameter   (names read by any ScalarInput of the feature)
//   feature   -> feature     (featureId / sketchId / seedFeatureIds references)
//   feature   -> feature     (body chain: a feature that reads body B depends on the last
//                             feature that wrote B before it in the tree)

import { type ModelDocument, type Feature, type Id } from './schema.ts';
import { ExpressionError, parseExpression, referencedIdentifiers } from './expr.ts';

export const paramNode = (id: Id): string => `p:${id}`;
export const featureNode = (id: Id): string => `f:${id}`;

export interface GraphIssue {
  readonly code: 'PARSE' | 'UNKNOWN_IDENTIFIER' | 'DUPLICATE_NAME' | 'MISSING_FEATURE' | 'RESERVED_NAME';
  readonly node: string;
  readonly message: string;
  readonly span?: { start: number; end: number };
}

export interface Graph {
  readonly nodes: readonly string[];
  /** feature id -> (body id it reads -> feature id that last wrote that body before it) */
  readonly bodyInputs: ReadonlyMap<Id, ReadonlyMap<Id, Id>>;
  /** node -> nodes it depends on */
  readonly deps: ReadonlyMap<string, ReadonlySet<string>>;
  /** node -> nodes that depend on it */
  readonly dependents: ReadonlyMap<string, ReadonlySet<string>>;
  /** Position in the document (parameters first, then features); used as a stable tie-break. */
  readonly priority: ReadonlyMap<string, number>;
  readonly issues: readonly GraphIssue[];
}

interface Scan {
  exprs: string[];
  featureRefs: Set<Id>;
  bodyRefs: Set<Id>;
}

/** Collects references from a feature without knowing its concrete type. Unknown fields are ignored. */
function scanFeature(node: unknown, out: Scan, key?: string): void {
  if (Array.isArray(node)) {
    for (const el of node) {
      if (typeof el === 'string' && key === 'seedFeatureIds') out.featureRefs.add(el);
      else if (typeof el === 'string' && key === 'tools') out.bodyRefs.add(el);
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

export function createsBody(f: Feature): boolean {
  return (f.kind === 'extrude' || f.kind === 'revolve') && f.operation === 'newBody';
}

export function writesBody(f: Feature): string | undefined {
  if (f.kind === 'fillet' || f.kind === 'chamfer' || f.kind === 'hole' || f.kind === 'shell' || f.kind === 'boolean') return f.target;
  if ((f.kind === 'extrude' || f.kind === 'revolve') && f.operation !== 'newBody') return f.target;
  return undefined;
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

  // Parameters: names must be unique and not reserved.
  const nameToParam = new Map<string, Id>();
  for (const p of doc.parameters) {
    addNode(paramNode(p.id));
    if (nameToParam.has(p.name)) {
      issues.push({ code: 'DUPLICATE_NAME', node: paramNode(p.id), message: `parameter name '${p.name}' is used twice` });
    } else if (p.name === 'pi' || p.name === 'e' || p.name === 'true' || p.name === 'false') {
      issues.push({ code: 'RESERVED_NAME', node: paramNode(p.id), message: `'${p.name}' is reserved` });
    } else {
      nameToParam.set(p.name, p.id);
    }
  }
  for (const p of doc.parameters) {
    let names: Set<string>;
    try {
      names = referencedIdentifiers(parseExpression(p.expr));
    } catch (err) {
      const span = err instanceof ExpressionError ? err.span : undefined;
      issues.push({ code: 'PARSE', node: paramNode(p.id), message: (err as Error).message, span });
      continue;
    }
    for (const name of names) {
      const target = nameToParam.get(name);
      if (target === undefined) {
        issues.push({ code: 'UNKNOWN_IDENTIFIER', node: paramNode(p.id), message: `unknown parameter '${name}'` });
      } else {
        addEdge(paramNode(p.id), paramNode(target));
      }
    }
  }

  // Features in tree order, with body-chain edges.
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
    if (f.kind === 'unknown') continue; // kept but not wired; reported as an error by the regenerator

    const scan: Scan = { exprs: [], featureRefs: new Set(), bodyRefs: new Set() };
    scanFeature(f, scan);

    for (const expr of scan.exprs) {
      let names: Set<string>;
      try {
        names = referencedIdentifiers(parseExpression(expr));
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
    if (f.kind === 'boolean') for (const tool of f.tools) writer.delete(tool);
  }

  return { nodes, bodyInputs, deps, dependents, priority, issues };
}

/** Strongly connected components with more than one node, or a self-loop. */
export function findCycles(g: Graph): string[][] {
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];

  const strong = (v: string): void => {
    idx.set(v, index);
    low.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);
    for (const w of g.deps.get(v) ?? []) {
      if (!idx.has(w)) {
        strong(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, idx.get(w)!));
      }
    }
    if (low.get(v) === idx.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      const selfLoop = comp.length === 1 && (g.deps.get(v)?.has(v) ?? false);
      if (comp.length > 1 || selfLoop) cycles.push(comp.reverse());
    }
  };
  for (const v of g.nodes) if (!idx.has(v)) strong(v);
  return cycles;
}

/**
 * Topological order of the nodes that are not on a cycle (dependencies first). Ties are
 * broken by document position, so an unchanged document always gives the same order.
 */
export function topologicalOrder(g: Graph, excluded: ReadonlySet<string>): string[] {
  const indeg = new Map<string, number>();
  for (const n of g.nodes) if (!excluded.has(n)) indeg.set(n, 0);
  for (const n of g.nodes) {
    if (excluded.has(n)) continue;
    for (const d of g.deps.get(n) ?? []) if (!excluded.has(d)) indeg.set(n, indeg.get(n)! + 1);
  }
  const ready: string[] = [...indeg].filter(([, d]) => d === 0).map(([n]) => n);
  const out: string[] = [];
  const byPriority = (a: string, b: string): number => g.priority.get(a)! - g.priority.get(b)!;
  while (ready.length) {
    ready.sort(byPriority);
    const n = ready.shift()!;
    out.push(n);
    for (const m of g.dependents.get(n) ?? []) {
      if (!indeg.has(m)) continue;
      indeg.set(m, indeg.get(m)! - 1);
      if (indeg.get(m) === 0) ready.push(m);
    }
  }
  return out;
}

/** Seeds plus everything that transitively depends on a seed. */
export function dirtyClosure(g: Graph, seeds: Iterable<string>): Set<string> {
  const dirty = new Set<string>();
  const queue = [...seeds];
  while (queue.length) {
    const n = queue.pop()!;
    if (dirty.has(n)) continue;
    dirty.add(n);
    for (const m of g.dependents.get(n) ?? []) queue.push(m);
  }
  return dirty;
}

/** Everything a node transitively depends on (used to find blocked features). */
export function transitiveDeps(g: Graph, node: string): Set<string> {
  const seen = new Set<string>();
  const queue = [...(g.deps.get(node) ?? [])];
  while (queue.length) {
    const n = queue.pop()!;
    if (seen.has(n)) continue;
    seen.add(n);
    for (const d of g.deps.get(n) ?? []) queue.push(d);
  }
  return seen;
}
