// Pick slots of a dialog that takes more than one kind of pick (P4-02): a pattern takes faces for its features and an edge or a
// round face for its axis; a mirror takes a flat face for its plane. The viewport adds picks to the one list the store holds
// (dialogPicks), so this hook keeps each slot's list and copies the store into the slot being picked into. Changing slot keeps
// each slot's list, so going back to a slot shows the picks it still has. The lists are refs, so a change of slot always
// reads the latest list, not one from an earlier render.

import { useEffect, useReducer, useRef, useState } from 'react';
import type { TopoPick } from '../../model/selection';
import { useWorkspace, workspaceStore, type PickKind } from '../../state/workspace-store';
import { setDialogPickKind } from './dialog-session';

export type PickSlot = 'seeds' | 'axis' | 'plane' | 'extent';

export type SlotPicks = Record<PickSlot, readonly TopoPick[]>;

export function samePick(a: TopoPick, b: TopoPick): boolean {
  return a.kind === b.kind && a.bodyId === b.bodyId && a.key === b.key;
}

function sameList(a: readonly TopoPick[], b: readonly TopoPick[]): boolean {
  return a.length === b.length && a.every((p, i) => samePick(p, b[i]!));
}

/**
 * The slots of an open dialog. `enter(slot, kind)` makes a slot the one the viewport picks into, with the given kind of
 * pick. `setSlotPicks` replaces a slot's list (a pick removed from a row, or the list cleared when the kind changes).
 */
export function usePickSlots(initialSlot: PickSlot, options: { readonly onPick?: () => void } = {}) {
  const dialogPicks = useWorkspace((s) => s.dialogPicks);
  // A pick that arrives from the viewport (not a change of slot) is reported: the dialog can show its result then.
  const onPick = useRef(options.onPick);
  onPick.current = options.onPick;
  const [slot, setSlot] = useState<PickSlot>(initialSlot);
  const slotRef = useRef<PickSlot>(initialSlot);
  const lists = useRef<SlotPicks>({ seeds: [], axis: [], plane: [], extent: [] });
  const [, redraw] = useReducer((n: number) => n + 1, 0);

  // The active slot follows the viewport's picks.
  useEffect(() => {
    const current = slotRef.current;
    const before = lists.current[current];
    if (sameList(before, dialogPicks)) return;
    lists.current = { ...lists.current, [current]: dialogPicks };
    if (dialogPicks.length > before.length) onPick.current?.();
    redraw();
  }, [dialogPicks]);

  const enter = (next: PickSlot, kind: PickKind) => {
    const previous = slotRef.current;
    lists.current = { ...lists.current, [previous]: workspaceStore.getState().dialogPicks };
    slotRef.current = next;
    setSlot(next);
    workspaceStore.getState().setDialogPicks(lists.current[next]);
    setDialogPickKind(kind);
    redraw();
  };

  const setSlotPicks = (s: PickSlot, list: readonly TopoPick[]) => {
    lists.current = { ...lists.current, [s]: list };
    if (slotRef.current === s) workspaceStore.getState().setDialogPicks(list);
    redraw();
  };

  return { slot, picks: lists.current, enter, setSlotPicks };
}
