// The feature tree's view of a document: names, kinds, statuses and dependencies, in plain words.
// Pure TypeScript with no React. The tree and the properties panel read these; nothing here changes the model.

import { directDependents, featureReferences, KIND_LABELS, type Feature, type FeatureState, type Id, type ModelDocument, type TopoRef } from '@cad/document';
import type { SelectionItem, TopologyKeys } from '../model/selection';

export type FeatureKindName = Feature['kind'];

/** What a tree row is: a feature kind, or a mirror (a pattern whose spec is a mirror), which has its own icon and name. */
export type RowKind = FeatureKindName | 'mirror';

/** What is wrong with the edges and faces a step was given: they are gone, or a change left them in several pieces. */
export function referenceTrouble(issues: readonly { readonly state: 'lost' | 'ambiguous' }[]): string {
  const lost = issues.filter((i) => i.state === 'lost').length;
  if (lost > 0) return `${lost} selected ${lost === 1 ? 'edge or face is' : 'edges or faces are'} no longer found`;
  return `${issues.length} selected ${issues.length === 1 ? 'edge or face is' : 'edges or faces are'} now in several pieces`;
}

export function rowKindOf(f: Feature): RowKind {
  return f.kind === 'pattern' && f.spec.type === 'mirror' ? 'mirror' : f.kind;
}

/** The name a feature kind shows in the tree and in new-feature defaults. */
export function featureKindLabel(kind: RowKind): string {
  switch (kind) {
    case 'mirror':
      return 'Mirror';
    case 'boolean':
      return 'Combine';
    case 'sketch':
      return 'Sketch';
    case 'extrude':
      return 'Extrude';
    case 'revolve':
      return 'Revolve';
    case 'fillet':
      return 'Fillet';
    case 'chamfer':
      return 'Chamfer';
    case 'boolean':
      return 'Boolean';
    case 'hole':
      return 'Hole';
    case 'shell':
      return 'Shell';
    case 'pattern':
      return 'Pattern';
    case 'referencePlane':
      return 'Reference plane';
    case 'split':
    case 'deleteBody':
    case 'sweep':
    case 'loft':
    case 'helix':
    case 'thread':
    case 'import':
    case 'move':
    case 'rotate':
    case 'place':
    case 'scale':
    case 'rib':
    case 'draft':
    case 'thicken':
    case 'surface':
    case 'standardPart':
    case 'cable':
    case 'channel':
      return KIND_LABELS[kind];
    case 'unknown':
      return 'Feature';
  }
}

/** Which icon the tree shows for a kind. Names are in ui/Icon. */
export function featureIcon(kind: RowKind): 'sketch' | 'extrude' | 'revolve' | 'sweep' | 'loft' | 'helix' | 'fillet' | 'chamfer' | 'shell' | 'hole' | 'pattern' | 'mirror' | 'boolean' | 'split' | 'delete-part' | 'plane' | 'body' | 'move' | 'rotate' | 'scale' | 'thicken' | 'draft' | 'rib' | 'surface' | 'standardPart' | 'place' | 'cable' {
  switch (kind) {
    case 'mirror':
      return 'mirror';
    case 'boolean':
      return 'boolean';
    case 'sweep':
      return 'sweep';
    case 'loft':
      return 'loft';
    case 'helix':
      return 'helix';
    case 'split':
      return 'split';
    case 'move':
      return 'move';
    case 'place':
      return 'place';
    case 'cable':
    case 'channel':
      return 'cable';
    case 'rotate':
      return 'rotate';
    case 'scale':
      return 'scale';
    case 'thicken':
      return 'thicken';
    case 'draft':
      return 'draft';
    case 'rib':
      return 'rib';
    case 'surface':
      return 'surface';
    case 'standardPart':
      return 'standardPart';
    case 'deleteBody':
      return 'delete-part';
    case 'sketch':
      return 'sketch';
    case 'extrude':
      return 'extrude';
    case 'revolve':
      return 'revolve';
    case 'fillet':
      return 'fillet';
    case 'chamfer':
      return 'chamfer';
    case 'shell':
      return 'shell';
    case 'hole':
      return 'hole';
    case 'pattern':
      return 'pattern';
    case 'referencePlane':
      return 'plane';
    default:
      return 'body';
  }
}

/** The next free default name for a new feature of a kind: "Extrude 3" when two extrudes exist. */
/** A mirror is a pattern in the document; its name still says Mirror. */
export function defaultFeatureName(doc: ModelDocument, kind: FeatureKindName | 'mirror' | 'text'): string {
  const label = kind === 'mirror' ? 'Mirror' : kind === 'text' ? 'Text' : featureKindLabel(kind);
  const taken = new Set(doc.features.map((f) => f.name));
  for (let n = 1; ; n++) {
    const name = `${label} ${n}`;
    if (!taken.has(name)) return name;
  }
}

/** Parameter or feature ids (`p:<id>`, `f:<id>`) as the words the user knows them. */
export function nodeName(doc: ModelDocument, node: string): string {
  if (node.startsWith('p:')) {
    const p = doc.parameters.find((x) => x.id === node.slice(2));
    return p ? p.name : 'a missing parameter';
  }
  if (node.startsWith('f:')) {
    const f = doc.features.find((x) => x.id === node.slice(2));
    return f ? f.name : 'a missing feature';
  }
  return node;
}

/** A status as the tree shows it: a tone for the colour, a short label, and an optional sentence for the detail line. */
export interface FeatureStatus {
  readonly tone: 'ok' | 'pending' | 'error' | 'blocked' | 'muted' | 'warn';
  readonly label: string;
  readonly detail?: string;
  /**
   * For a blocked feature: what holds it back, in order. `featureId` is set when the cause is a feature (the row can select
   * it); a parameter cause has none. Empty or absent for every other status.
   */
  readonly causes?: readonly FeatureCause[];
}

export interface FeatureCause {
  /** The node as the model names it: "f:<featureId>" or "p:<parameterId>". */
  readonly node: string;
  readonly name: string;
  readonly featureId: string | null;
}

/** Plain-word text for a kernel or feature message: a leading "name: " is removed, so the feature name is never repeated. */
export function plainFailure(message: string, featureName?: string): string {
  let text = message.trim();
  // "fillet: operation failed" and "Fillet: fillet: ..." both begin with a label that the feature name already gives.
  const lead = /^(?:[A-Za-z][\w ]*?):\s+/;
  for (let i = 0; i < 3 && lead.test(text); i++) {
    const head = text.slice(0, text.indexOf(':')).trim().toLowerCase();
    const name = (featureName ?? '').trim().toLowerCase();
    if (head === name || /^(fillet|chamfer|extrude|revolve|shell|boolean|sketch|hole|pattern|operation|kernel|feature)$/.test(head)) {
      text = text.slice(text.indexOf(':') + 1).trim();
    } else {
      break;
    }
  }
  if (text === '' || text === 'operation failed') return 'The app could not complete this step.';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The status of one feature in the latest run. `state` is undefined before the first run. */
export function featureStatus(doc: ModelDocument, feature: Feature, state: FeatureState | undefined): FeatureStatus {
  if (state === undefined) return { tone: 'pending', label: 'Waiting to rebuild' };
  switch (state.state) {
    case 'ok':
      return state.summary ? { tone: 'ok', label: 'Built', detail: state.summary } : { tone: 'ok', label: 'Built' };
    case 'suppressed':
      return { tone: 'muted', label: 'Suppressed', detail: 'Skipped in the model. Its body passes through unchanged.' };
    case 'rolledBack':
      return { tone: 'muted', label: 'Rolled back', detail: 'After the rollback bar. Not part of the model.' };
    case 'error':
      return {
        tone: 'error',
        label: 'Failed',
        detail: plainFailure(state.message, feature.name) + (state.likelyCause ? ` ${state.likelyCause}` : ''),
      };
    case 'referenceIssue':
      return {
        tone: 'error',
        label: state.issues.some((i) => i.state === 'lost') ? 'Reference lost' : 'Select again',
        detail: `${referenceTrouble(state.issues)}. Select ${state.issues.length === 1 ? 'it' : 'them'} again.`,
      };
    case 'blocked': {
      const causes = blockingCauses(doc, state.because);
      const names = [...new Set(causes.map((c) => c.name))];
      return {
        tone: 'blocked',
        label: `Blocked by ${names.join(', ')}`,
        detail: `Caused by ${names.join(', ')}. This feature cannot build until ${names.length === 1 ? 'it is' : 'they are'} fixed.`,
        causes,
      };
    }
    case 'unsupported':
      return { tone: 'warn', label: 'Not supported yet', detail: `${state.kind} is not available in this version.` };
    case 'cycle':
      return { tone: 'error', label: 'Dependency cycle', detail: `It depends on itself through ${state.cycle.map((n) => nodeName(doc, n)).join(' and ')}.` };
  }
}

/** The causes of a block, each once, in the order the model gives them. */
export function blockingCauses(doc: ModelDocument, because: readonly string[]): FeatureCause[] {
  const seen = new Set<string>();
  const out: FeatureCause[] = [];
  for (const node of because) {
    if (seen.has(node)) continue;
    seen.add(node);
    out.push({ node, name: nodeName(doc, node), featureId: node.startsWith('f:') ? node.slice(2) : null });
  }
  return out;
}

/** What a feature reads and what reads it. Names, in tree order. */
export function dependencyNames(doc: ModelDocument, featureId: Id): { readonly dependsOn: string[]; readonly dependents: string[] } {
  const feature = doc.features.find((f) => f.id === featureId);
  const dependsOn = feature ? featureReferences(feature).features.map((id) => nodeName(doc, `f:${id}`)) : [];
  const dependents = directDependents(doc, featureId).map((id) => nodeName(doc, `f:${id}`));
  return { dependsOn: [...new Set(dependsOn)], dependents };
}

/** The sentence a delete shows before it goes ahead. Lists every direct dependant by name. Null when nothing uses it. */
export function deleteWarning(doc: ModelDocument, featureId: Id): string | null {
  const names = dependencyNames(doc, featureId).dependents;
  if (names.length === 0) return null;
  return `${names.join(', ')} ${names.length === 1 ? 'uses' : 'use'} this feature, so ${names.length === 1 ? 'it is' : 'they are'} deleted too.`;
}

/** The row the tree shows for each feature, in tree order. */
export interface FeatureRow {
  readonly id: Id;
  readonly name: string;
  readonly kind: RowKind;
  readonly index: number;
  readonly suppressed: boolean;
  /** True when the feature sits after the rollback bar. */
  readonly rolledBack: boolean;
  readonly status: FeatureStatus;
}

export function featureRows(doc: ModelDocument, features: Readonly<Record<Id, FeatureState>>): FeatureRow[] {
  const rollbackIndex = doc.rollbackFeatureId === null ? -1 : doc.features.findIndex((f) => f.id === doc.rollbackFeatureId);
  return doc.features.map((f, index) => ({
    id: f.id,
    name: f.name,
    kind: rowKindOf(f),
    index,
    suppressed: f.suppressed,
    rolledBack: rollbackIndex >= 0 && index > rollbackIndex,
    status: featureStatus(doc, f, features[f.id]),
  }));
}

/** The feature a selection item belongs to. Faces and edges carry their key, whose first part is the creating feature. */
export function owningFeature(item: SelectionItem | null | undefined): Id | null {
  if (!item || (item.kind !== 'face' && item.kind !== 'edge') || item.key === undefined) return null;
  const slash = item.key.indexOf('/');
  if (slash <= 0) return null;
  return item.key.slice(0, slash);
}

/**
 * The face selections a feature owns, on every body that shows it. Used to highlight a feature's faces when it is
 * picked in the tree. A face belongs to the feature whose id starts its key.
 */
export function faceSelectionsOf(
  featureId: Id,
  bodies: Readonly<Record<string, TopologyKeys | undefined>>,
): SelectionItem[] {
  const out: SelectionItem[] = [];
  for (const [bodyId, keys] of Object.entries(bodies)) {
    if (!keys) continue;
    keys.faces.forEach((key, index) => {
      if (key !== undefined && key.startsWith(`${featureId}/`)) out.push({ kind: 'face', bodyId, index, key });
    });
  }
  return out;
}

/** The body a feature writes (what its result belongs to), for picking a target body. Undefined for features without one. */
export function bodyOfFeature(feature: Feature): Id | undefined {
  if (feature.kind === 'extrude' || feature.kind === 'revolve') return feature.operation === 'newBody' ? feature.id : feature.target;
  if (feature.kind === 'fillet' || feature.kind === 'chamfer' || feature.kind === 'shell') return feature.target;
  return undefined;
}

/**
 * The viewport selection that matches stored references: each reference's key is found in the shown body's keys.
 * A reference whose key is not shown is left out; the dialog then says the item must be picked again.
 */
export function selectionsForRefs(
  refs: readonly TopoRef[],
  kind: 'face' | 'edge',
  bodies: Readonly<Record<string, TopologyKeys | undefined>>,
): SelectionItem[] {
  const out: SelectionItem[] = [];
  for (const ref of refs) {
    for (const [bodyId, keys] of Object.entries(bodies)) {
      if (!keys) continue;
      const table = kind === 'face' ? keys.faces : keys.edges;
      const index = table.indexOf(ref.key);
      if (index >= 0) {
        out.push({ kind, bodyId, index, key: ref.key });
        break;
      }
    }
  }
  return out;
}
