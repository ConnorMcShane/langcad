// `show(part, visible: false)` in the program hides that part in the 3D view, as its eye button in the parts list does. The button stays
// free: it changes only the view, and the program has the word again when its own line changes.

import type { StoreApi } from 'zustand/vanilla';

type Bodies = readonly { readonly id: string; readonly visible: boolean }[];
interface Model { readonly document: { readonly bodies: Bodies } }
interface View { setBodyVisible(id: string, visible: boolean): void }

const hiddenIn = (bodies: Bodies): Set<string> => new Set(bodies.filter((b) => !b.visible).map((b) => b.id));

/** Carries what the program hides to the view, now and after every change of the model. Returns how to stop it. */
export function followProgram(model: Pick<StoreApi<Model>, 'getState' | 'subscribe'>, view: Pick<StoreApi<View>, 'getState'>): () => void {
  let before = new Set<string>();
  const carry = (document: Model['document']): void => {
    const now = hiddenIn(document.bodies);
    for (const id of now) if (!before.has(id)) view.getState().setBodyVisible(id, false);
    for (const id of before) if (!now.has(id)) view.getState().setBodyVisible(id, true);
    before = now;
  };
  carry(model.getState().document);
  return model.subscribe((next, prev) => {
    if (next.document !== prev.document) carry(next.document);
  });
}
