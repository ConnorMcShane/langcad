// Compares two models the way the program text defines them (ADR-019). A program states no stored face measurements and no hidden
// parameter ids. It writes a drawn position to a millionth of a millimetre, and an opened model always lists the body of each step
// that makes one and its default variant. A saved and opened model equals the first one in everything else.

import { createsBody } from '../graph/graph';
import type { ModelDocument } from '../schema/types';

function withoutMeasurements(v: unknown): unknown {
  if (typeof v === 'number') return Math.round(v * 1e6) / 1e6 + 0;
  if (Array.isArray(v)) return v.map(withoutMeasurements);
  if (typeof v !== 'object' || v === null) return v;
  return Object.fromEntries(Object.entries(v).filter(([k, x]) => k !== 'fingerprint' && x !== undefined).map(([k, x]) => [k, withoutMeasurements(x)]));
}

/** The model with parameters known by name and without stored measurements. */
export function modelMeaning(doc: ModelDocument): ModelDocument {
  const nameOf = new Map(doc.parameters.map((p) => [p.id, p.name]));
  const made = doc.features.filter(createsBody).map((f) => doc.bodies.find((b) => b.id === f.id) ?? { id: f.id, name: f.name, visible: true });
  const variants = doc.configurations.length > 0 ? doc.configurations : [{ id: 'default', name: 'Default', parameterOverrides: {}, suppressionOverrides: {} }];
  return withoutMeasurements({
    ...doc,
    parameters: doc.parameters.map((p) => ({ ...p, id: p.name })),
    bodies: made,
    configurations: variants.map((c) => ({ ...c, parameterOverrides: Object.fromEntries(Object.entries(c.parameterOverrides).map(([id, e]) => [nameOf.get(id) ?? id, e])) })),
  }) as ModelDocument;
}
