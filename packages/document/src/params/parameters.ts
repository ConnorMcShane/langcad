// Parameter manager: names, ranges, renames that rewrite every reference, dependency listing,
// and deletion of unused parameters. Every function here is pure: it takes a document and
// returns a new one (or a report). The store applies the result as one transaction.

import { buildGraph, type Diagnostic, EditError, featureNode, type Id, type ModelDocument, type Parameter, parameterNameRefusal, paramNode, referencedNames, renameIdentifiers } from '@cad/language';

/** Deep copy where every `expr` string is passed through `fn`. Other values are kept as they are. */
export function mapExpressions<T>(value: T, fn: (expr: string) => string): T {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) {
    let changed = false;
    const out = value.map((v) => {
      const n = mapExpressions(v, fn);
      if (n !== v) changed = true;
      return n;
    });
    return (changed ? out : value) as T;
  }
  const rec = value as Record<string, unknown>;
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    const n = k === 'expr' && typeof v === 'string' ? fn(v) : mapExpressions(v, fn);
    if (n !== v) changed = true;
    out[k] = n;
  }
  return (changed ? out : value) as T;
}

/** Every expression string in the document, with the place it sits (for listings). */
function expressionSites(doc: ModelDocument): { where: string; expr: string }[] {
  const sites: { where: string; expr: string }[] = [];
  for (const p of doc.parameters) sites.push({ where: paramNode(p.id), expr: p.expr });
  for (const f of doc.features) {
    const visit = (v: unknown): void => {
      if (typeof v !== 'object' || v === null) return;
      if (Array.isArray(v)) {
        v.forEach(visit);
        return;
      }
      for (const [k, x] of Object.entries(v)) {
        if (k === 'expr' && typeof x === 'string') sites.push({ where: featureNode(f.id), expr: x });
        else visit(x);
      }
    };
    visit(f);
  }
  for (const c of doc.configurations) {
    for (const [pid, expr] of Object.entries(c.parameterOverrides)) sites.push({ where: `config:${c.id}:${paramNode(pid)}`, expr });
  }
  return sites;
}

/** Null when the name is usable for `paramId`, otherwise the reason it is not. */
export function parameterNameIssue(doc: ModelDocument, name: string, paramId?: Id): Diagnostic | null {
  const refusal = parameterNameRefusal(name);
  if (refusal) return refusal;
  if (doc.parameters.some((p) => p.name === name && p.id !== paramId)) {
    return { code: 'DUPLICATE_NAME', message: `a parameter named '${name}' already exists` };
  }
  return null;
}

/**
 * A dependency path in words, from the first name back to itself: "a depends on b, which depends on a".
 * A path of one name is a parameter that depends on itself.
 */
export function chainText(path: readonly string[]): string {
  if (path.length < 2 || (path.length === 2 && path[0] === path[1])) return `${path[0] ?? ''} depends on itself`;
  if (path.length === 2) return `${path[0]} depends on ${path[1]}`;
  return path.slice(1).reduce((text, next, i) => `${text}${i === 0 ? ' depends on ' : ', which depends on '}${next}`, `${path[0]}`);
}

/**
 * The first cycle among the parameters' expressions, in words: "a depends on b, which depends on a". Null when no
 * parameter reads itself through others. Only parameter names count; functions and unknown names are not followed.
 */
export function parameterCycle(doc: Pick<ModelDocument, 'parameters'>): string | null {
  const byName = new Map(doc.parameters.map((p) => [p.name, p]));
  const reads = (name: string): string[] => {
    const p = byName.get(name);
    if (!p) return [];
    try {
      return [...referencedNames(p.expr)].filter((n) => byName.has(n));
    } catch {
      return [];
    }
  };
  const onPath: string[] = [];
  const done = new Set<string>();
  const visit = (name: string): string[] | null => {
    if (onPath.includes(name)) return [...onPath.slice(onPath.indexOf(name)), name];
    if (done.has(name)) return null;
    onPath.push(name);
    for (const next of reads(name)) {
      const cycle = visit(next);
      if (cycle) return cycle;
    }
    onPath.pop();
    done.add(name);
    return null;
  };
  for (const p of doc.parameters) {
    const cycle = visit(p.name);
    if (!cycle) continue;
    return chainText(cycle);
  }
  return null;
}

/** Range check: a declared min must not exceed max. */
export function rangeIssue(p: Pick<Parameter, 'name' | 'min' | 'max'>): Diagnostic | null {
  if (p.min !== undefined && p.max !== undefined && p.min > p.max) {
    return { code: 'INVALID_RANGE', message: `${p.name}: minimum ${p.min} is greater than maximum ${p.max}` };
  }
  return null;
}

/** Renames a parameter and rewrites every expression that reads it. Returns a new document. */
export function renameParameter(doc: ModelDocument, paramId: Id, newName: string): ModelDocument {
  const param = doc.parameters.find((p) => p.id === paramId);
  if (!param) throw new EditError('NOT_FOUND', `no parameter ${paramId}`);
  const issue = parameterNameIssue(doc, newName, paramId);
  if (issue) throw new EditError(issue.code, issue.message);
  if (newName === param.name) return doc;
  const renames = new Map([[param.name, newName]]);
  // An expression that does not parse is left as it is; its own diagnostic reports it.
  const rewrite = (expr: string): string => {
    try {
      return renameIdentifiers(expr, renames);
    } catch {
      return expr;
    }
  };
  return {
    ...doc,
    parameters: doc.parameters.map((p) => (p.id === paramId ? { ...p, name: newName, expr: rewrite(p.expr) } : { ...p, expr: rewrite(p.expr) })),
    features: doc.features.map((f) => (f.kind === 'unknown' ? f : mapExpressions(f, rewrite))),
    configurations: doc.configurations.map((c) => ({
      ...c,
      parameterOverrides: Object.fromEntries(Object.entries(c.parameterOverrides).map(([k, v]) => [k, rewrite(v)])),
    })),
  };
}

export interface ParameterUsage {
  /** Parameter ids whose expressions read this parameter. */
  readonly readBy: readonly Id[];
  /** Feature ids with an expression that reads this parameter. */
  readonly featuresUsing: readonly Id[];
  /** Configurations that override this parameter. */
  readonly configurationsOverriding: readonly Id[];
}

/** The names that each expression of a finished document reads. The table of parameters asks for every one of them after each change. */
const read = new WeakMap<ModelDocument, readonly { readonly where: string; readonly names: ReadonlySet<string> }[]>();

function namesRead(doc: ModelDocument): readonly { readonly where: string; readonly names: ReadonlySet<string> }[] {
  const known = read.get(doc);
  if (known) return known;
  const all = [...expressionSites(doc)].flatMap((site) => {
    try {
      return [{ where: site.where, names: referencedNames(site.expr) }];
    } catch {
      return [];
    }
  });
  // Finished documents are frozen. One that is being made can still change.
  if (Object.isFrozen(doc)) read.set(doc, all);
  return all;
}

/** Who reads a parameter. Built from the expressions, so it also covers sketches and configurations. */
export function parameterUsage(doc: ModelDocument, paramId: Id): ParameterUsage {
  const param = doc.parameters.find((p) => p.id === paramId);
  if (!param) throw new EditError('NOT_FOUND', `no parameter ${paramId}`);
  const readBy = new Set<Id>();
  const featuresUsing = new Set<Id>();
  const configs = new Set<Id>();
  for (const site of namesRead(doc)) {
    if (!site.names.has(param.name)) continue;
    if (site.where.startsWith('p:')) readBy.add(site.where.slice(2));
    else if (site.where.startsWith('f:')) featuresUsing.add(site.where.slice(2));
    else if (site.where.startsWith('config:')) configs.add(site.where.split(':')[1]!);
  }
  for (const c of doc.configurations) if (c.parameterOverrides[paramId] !== undefined) configs.add(c.id);
  return { readBy: [...readBy].sort(), featuresUsing: [...featuresUsing].sort(), configurationsOverriding: [...configs].sort() };
}

/** Parameters that nothing reads. These are the candidates for deletion. */
export function unusedParameters(doc: ModelDocument): Id[] {
  return doc.parameters.filter((p) => {
    const u = parameterUsage(doc, p.id);
    return u.readBy.length === 0 && u.featuresUsing.length === 0 && u.configurationsOverriding.length === 0;
  }).map((p) => p.id);
}

/** Deletes a parameter. Refuses while it is in use, and names the users. */
export function deleteParameter(doc: ModelDocument, paramId: Id): ModelDocument {
  const u = parameterUsage(doc, paramId);
  const users = [...u.readBy.map((p) => paramNode(p)), ...u.featuresUsing.map((f) => featureNode(f)), ...u.configurationsOverriding.map((c) => `config:${c}`)];
  if (users.length > 0) throw new EditError('PARAMETER_IN_USE', `parameter is used by ${users.join(', ')}`);
  return {
    ...doc,
    parameters: doc.parameters.filter((p) => p.id !== paramId),
    configurations: doc.configurations.map((c) => {
      const { [paramId]: _gone, ...rest } = c.parameterOverrides;
      void _gone;
      return { ...c, parameterOverrides: rest };
    }),
  };
}

export interface DependencyEdge {
  readonly from: string;
  readonly to: string;
}

/**
 * Edges of the dependency graph as `from -> to` node pairs, sorted. A parameter node is
 * `p:<id>` and a feature node is `f:<id>`. Used by the parameter panel to list dependencies.
 */
export function dependencyListing(doc: ModelDocument): DependencyEdge[] {
  const g = buildGraph(doc);
  const out: DependencyEdge[] = [];
  for (const [from, tos] of g.deps) for (const to of tos) out.push({ from, to });
  return out.sort((a, b) => (a.from === b.from ? (a.to < b.to ? -1 : a.to > b.to ? 1 : 0) : a.from < b.from ? -1 : 1));
}
