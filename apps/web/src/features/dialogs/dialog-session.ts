// Opening and closing a feature dialog. A dialog owns three things while it is open: a preview in the modelling layer,
// the viewport's pick mode (only edges or only faces are picked), and the selection those picks make. Closing it, by
// Cancel, Escape or OK, gives all three back, so a cancelled dialog leaves no trace.

import type { FeatureDialogState, PickKind, PlaneDialogState } from '../../state/workspace-store';

import { workspaceStore } from '../../state/workspace-store';
import { restoreViewOfDialog } from './dialog-view';
import { modelling } from '../../modelling/runtime';
import type { FilterKind, SelectionFilter } from '../../model/selection';

/** The kind of item a dialog's viewport picks: edges for fillet and chamfer, faces for shell, none for the rest. */
export function pickKindOf(kind: string): PickKind | null {
  if (kind === 'fillet' || kind === 'chamfer') return 'edge';
  if (kind === 'shell' || kind === 'thicken' || kind === 'draft' || kind === 'pattern' || kind === 'mirror' || kind === 'boolean' || kind === 'split' || kind === 'thread' || kind === 'standardPart' || kind === 'place' || kind === 'cable' || kind === 'text') return 'face';
  return null;
}

/**
 * Changes what the viewport picks while a dialog is open, without closing it: only faces, or only edges. The filter is
 * restored when the dialog closes. Pass null to stop picking, so the viewport selects as usual.
 */
export function setDialogPickKind(kind: PickKind | null): void {
  const s = workspaceStore.getState();
  if (kind === null) {
    // Stopping the pick gives the viewport its selection back, as the doc above says.
    if (savedFilter) {
      workspaceStore.setState({ selectionFilter: savedFilter });
      savedFilter = null;
    }
    s.setPickKind(null);
    s.setDialogPicks([]);
    return;
  }
  if (!savedFilter) savedFilter = { ...s.selectionFilter };
  workspaceStore.setState({ selectionFilter: { face: kind === 'face', edge: kind === 'edge', vertex: false, body: false } });
  s.setPickKind(kind);
}

let savedFilter: SelectionFilter | null = null;

/** Opens a dialog. Any dialog that is already open is closed first. */
export function openFeatureDialog(dialog: FeatureDialogState, pick: PickKind | null): void {
  closePlaneDialog();
  closeJointDialog();
  if (workspaceStore.getState().featureDialog) closeFeatureDialog();
  const s = workspaceStore.getState();
  if (pick) {
    savedFilter = { ...s.selectionFilter };
    const only: FilterKind = pick;
    const next: SelectionFilter = { face: only === 'face', edge: only === 'edge', vertex: false, body: false };
    workspaceStore.setState({ selectionFilter: next });
  }
  workspaceStore.getState().setFeatureDialog(dialog);
  workspaceStore.getState().setPickKind(pick);
}

/** Closes the open dialog, if any: the preview is discarded, the picks are cleared and the filters are restored. */
export function closeFeatureDialog(): void {
  const s = workspaceStore.getState();
  if (!s.featureDialog && s.pickKind === null) return;
  restoreViewOfDialog();
  modelling.discardPreview();
  modelling.endInput();
  if (savedFilter) {
    workspaceStore.setState({ selectionFilter: savedFilter });
    savedFilter = null;
  }
  s.selectItems([]);
  s.setPickKind(null);
  s.setFeatureDialog(null);
}

/** A row of the feature list that a dialog may take: a sketch, a plane (origin or reference), or a feature. */
export interface ListItem {
  readonly kind: 'sketch' | 'plane' | 'feature';
  readonly id: string;
  readonly name: string;
}

/** What the open dialog says about a list pick: taken, or refused with the reason in words. */
export interface ListPickResult {
  readonly ok: boolean;
  readonly message?: string;
}

let listPicker: ((item: ListItem) => ListPickResult) | null = null;

/** The open dialog registers this to take picks from the feature list. Pass null to remove it. */
export function setListPicker(fn: ((item: ListItem) => ListPickResult) | null): void {
  listPicker = fn;
}

/**
 * Offers a feature-list row to the open dialog. Returns null when no dialog is open, so the row keeps its normal
 * behaviour. Otherwise the dialog decides: it fills a field, or refuses and says why.
 */
export function offerListPick(item: ListItem): ListPickResult | null {
  return listPicker ? listPicker(item) : null;
}

/** Opens the offset-plane dialog. Any feature dialog is closed first; the plane dialog keeps its own preview. */
export function openPlaneDialog(dialog: PlaneDialogState): void {
  closeFeatureDialog();
  closeJointDialog();
  workspaceStore.getState().setPlaneDialog(dialog);
}

/** Closes the plane dialog, if open: its preview is discarded, and nothing it previewed stays. */
export function closePlaneDialog(): void {
  if (!workspaceStore.getState().planeDialog) return;
  restoreViewOfDialog();
  modelling.discardPreview();
  workspaceStore.getState().setPlaneDialog(null);
}

/** Opens the joint dialog for a new joint, or for the one with this name. */
export function openJointDialog(id: string | null): void {
  closePlaneDialog();
  closeFeatureDialog();
  closeJointDialog();
  workspaceStore.getState().setJointDialog({ id });
}

/** Opens the window that draws gears and belts. It closes as the joint dialog does. */
export function openGearsDialog(): void {
  openJointDialog(null);
  workspaceStore.getState().setJointDialog({ id: null, gears: true });
}

/** Closes the joint dialog, if open, and gives the view its bodies, filters and selection back. */
export function closeJointDialog(): void {
  if (!workspaceStore.getState().jointDialog) return;
  restoreViewOfDialog();
  setDialogPickKind(null);
  modelling.endInput();
  workspaceStore.getState().setJointDialog(null);
}
