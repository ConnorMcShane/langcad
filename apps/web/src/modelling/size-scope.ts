// The named values a sketch size may read, taken from the latest committed run of the document. This is the adapter
// between the modelling state and the document's size checks; it holds no expression logic of its own.

import type { Id, ModelDocument, SizeScope, Value } from '@cad/document';
import { envFromValues } from './feature-forms';

/**
 * The scope for sizes: every parameter whose value evaluated, and every parameter that exists but cannot be used,
 * with the reason in words. A parameter on a cycle is reported as circular.
 */
export function sizeScopeOf(doc: ModelDocument, values: ReadonlyMap<Id, Value>, issues: Readonly<Record<Id, string>>): SizeScope {
  const broken = new Map<string, { message: string; circular: boolean }>();
  for (const p of doc.parameters) {
    if (values.has(p.id)) continue;
    const issue = issues[p.id] ?? 'it has no value';
    if (/^cycle:|depends on/.test(issue)) {
      broken.set(p.name, { message: `Circular reference: ${issue.replace(/^cycle: /, '')}. Change one of the names in that loop.`, circular: true });
    } else {
      broken.set(p.name, { message: `${p.name} cannot be used: ${issue}.`, circular: false });
    }
  }
  return { env: envFromValues(doc, values), broken };
}
