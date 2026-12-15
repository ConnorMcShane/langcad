// Opening and closing a feature dialog. A dialog owns three things while it is open: a preview in the modelling layer,
// the viewport's pick mode (only edges or only faces are picked), and the selection those picks make. Closing it, by
// Cancel, Escape or OK, gives all three back, so a cancelled dialog leaves no trace.

import type { FeatureDialogState, PickKind } from '../../state/workspace-store';

import { workspaceStore } from '../../state/workspace-store';
import { modelling } from '../../modelling/runtime';
import type { FilterKind, SelectionFilter, SelectionItem } from '../../model/selection';

/** The kind of item a dialog's viewport picks: edges for fillet and chamfer, faces for shell, none for the rest. */
export function pickKindOf(kind: string): PickKind | null {
  if (kind === 'fillet' || kind === 'chamfer') return 'edge';
  if (kind === 'shell') return 'face';
  return null;
}

let savedFilter: SelectionFilter | null = null;

/** Opens a dialog. Any dialog that is already open is closed first. */
export function openFeatureDialog(dialog: FeatureDialogState, pick: PickKind | null, initialSelection: readonly SelectionItem[] = []): void {
  if (workspaceStore.getState().featureDialog) closeFeatureDialog();
  const s = workspaceStore.getState();
  if (pick) {
    savedFilter = { ...s.selectionFilter };
    const only: FilterKind = pick;
    const next: SelectionFilter = { face: only === 'face', edge: only === 'edge', vertex: false, body: false };
    workspaceStore.setState({ selectionFilter: next });
  }
  workspaceStore.getState().selectItems(initialSelection);
  workspaceStore.getState().setFeatureDialog(dialog);
  workspaceStore.getState().setPickKind(pick);
}

/** Closes the open dialog, if any: the preview is discarded, the picks are cleared and the filters are restored. */
export function closeFeatureDialog(): void {
  const s = workspaceStore.getState();
  if (!s.featureDialog && s.pickKind === null) return;
  modelling.discardPreview();
  if (savedFilter) {
    workspaceStore.setState({ selectionFilter: savedFilter });
    savedFilter = null;
  }
  s.selectItems([]);
  s.setPickKind(null);
  s.setFeatureDialog(null);
}
