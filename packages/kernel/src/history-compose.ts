// Composes the face and edge history of two operations run one after the other: `first` maps the original inputs to
// the intermediate body, `second` maps that body to the final one. The result maps the original inputs to the final body
// as one history. A sub-shape that the second step merges with others gives several `from` entries pointing at one
// `to`, as the history format describes (the merge rule of the document's provenance keys).

import type { HistoryMapping, OutAddr, TopoType } from './contract.js';

const keyOf = (kind: TopoType | 'solid', index: number): string => `${kind}:${index}`;

export function composeHistory(first: readonly HistoryMapping[], second: readonly HistoryMapping[]): HistoryMapping[] {
  // What the second step did to each sub-shape of the intermediate body.
  const hop = new Map<string, { to: OutAddr[]; deleted: boolean; oneToOne: boolean }>();
  for (const m of second) {
    const k = keyOf(m.from.kind, m.from.index);
    const cur = hop.get(k) ?? { to: [], deleted: true, oneToOne: true };
    if (m.relation !== 'deleted') {
      cur.deleted = false;
      cur.to.push(...m.to);
      if (m.relation !== 'same' || m.to.length !== 1) cur.oneToOne = false;
    }
    hop.set(k, cur);
  }
  const out: HistoryMapping[] = [];
  for (const m of first) {
    if (m.relation === 'deleted') {
      out.push(m);
      continue;
    }
    const finals: OutAddr[] = [];
    let chainSame = m.relation === 'same' && m.to.length === 1;
    for (const t of m.to) {
      const h = hop.get(keyOf(t.kind, t.index));
      if (h === undefined) {
        // The second step does not mention it (it is not a face or an edge it could change): it carries on unchanged.
        finals.push(t);
        continue;
      }
      if (h.deleted) continue;
      if (!h.oneToOne) chainSame = false;
      finals.push(...h.to);
    }
    const unique = [...new Map(finals.map((t) => [keyOf(t.kind, t.index), t])).values()];
    if (unique.length === 0) {
      out.push({ relation: 'deleted', from: m.from, to: [] });
      continue;
    }
    const relation = m.relation === 'generated' ? 'generated' : chainSame && unique.length === 1 ? 'same' : 'modified';
    out.push({ relation, from: m.from, to: unique });
  }
  return out;
}
