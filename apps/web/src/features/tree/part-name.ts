// The name a part is listed under. While a dialog's preview is up, the proposed document names the new part (the name
// typed in the dialog), so the list shows that name rather than the internal id; otherwise the committed document does.

import type { ModelDocument } from '@cad/document';

/** Returns the name of a part's feature: the preview's name first, then the committed one, then the id. */
export function partNameFor(committed: ModelDocument, preview: ModelDocument | null): (id: string) => string {
  const named = (doc: ModelDocument | null, id: string) => doc?.features.find((f) => f.id === id)?.name;
  return (id) => named(preview, id) ?? named(committed, id) ?? id;
}
