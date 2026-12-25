// The state the part tools read, live: the history, an open feature dialog, a preview, a build in progress and Measure.
// The toolbar and the tool search both read it, so a tool is off in one exactly when it is off in the other.
import { useStore } from 'zustand';
import { measureStore } from '../measure/measure-store';
import { modelling } from '../modelling/runtime';
import { useWorkspace } from '../state/workspace-store';
import type { PartToolState } from './part-tools';

export function usePartToolState(): PartToolState {
  const dialog = useWorkspace((s) => s.featureDialog ?? s.jointDialog);
  const canUndo = useStore(modelling.store, (s) => s.canUndo);
  const canRedo = useStore(modelling.store, (s) => s.canRedo);
  const busy = useStore(modelling.store, (s) => s.busy);
  const preview = useStore(modelling.store, (s) => s.preview);
  const measuring = useStore(measureStore, (s) => s.active);
  const assembly = useStore(modelling.store, (s) => s.document.bodies.length > 1);
  return { assembly, canUndo, canRedo, busy, locked: dialog !== null || preview !== null, measuring };
}
