// The drawings of the parts that are shown, made when the Drawing tool is pressed.
import { useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { modelling } from '../modelling/runtime';
import { PageDialog } from '../ui/PageDialog';
import type { DisplayMesh } from '../viewport/display-mesh';
import { closeDrawing, drawingInput, drawingPage, drawingStore } from './drawing';

export function DrawingDialog({ bodies, hidden }: { bodies: Readonly<Record<string, DisplayMesh>>; hidden: readonly string[] }) {
  const open = useStore(drawingStore, (s) => s.open);
  const doc = useStore(modelling.store, (s) => s.document);
  const params = useStore(modelling.store, (s) => s.paramValues);
  const page = useMemo(() => (open ? drawingPage(drawingInput(doc, Object.values(bodies).filter((m) => !hidden.includes(m.bodyId)), params)) : null), [open, doc, bodies, hidden, params]);
  return page ? createPortal(<PageDialog page={page} onClose={closeDrawing} />, document.body) : null;
}
