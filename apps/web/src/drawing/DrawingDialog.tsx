// The drawings of the parts that are shown, made when the Drawing tool is pressed. A size or a note is added with three clicks on the
// sheet and written into the program, so it is saved with the model and one undo takes it back.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { withMark, withoutMark, type NewMark } from '@cad/document';
import { modelling } from '../modelling/runtime';
import { workspaceStore } from '../state/workspace-store';
import { PageDialog } from '../ui/PageDialog';
import type { DisplayMesh } from '../viewport/display-mesh';
import { closeDrawing, drawingInput, drawingPage, drawingStore } from './drawing';
import { inPart, pointAt, viewAt, viewsOf, type ViewOnSheet } from './sheet-places';

type Kind = 'size' | 'note';
type P2 = readonly [number, number];
interface Started {
  readonly body: string;
  readonly on: ViewOnSheet;
  /** On paper. */
  readonly points: readonly P2[];
}

const SAY: Readonly<Record<Kind, readonly string[]>> = {
  size: ['Click the first point: the end of a line or the middle of a hole.', 'Click the second point.', 'Click where the number goes.'],
  note: ['Click what the note is about.', 'Click where the words go.', 'Type the note and press Enter.'],
};

async function write(source: string): Promise<void> {
  const r = await modelling.applyProgram(source, 'Change a drawing', 'user');
  if (!r.ok) workspaceStore.getState().showNotice('The drawing could not be changed. Fix the errors in the program first.');
}

export function DrawingDialog({ bodies, hidden }: { bodies: Readonly<Record<string, DisplayMesh>>; hidden: readonly string[] }) {
  const open = useStore(drawingStore, (s) => s.open);
  const doc = useStore(modelling.store, (s) => s.document);
  const params = useStore(modelling.store, (s) => s.paramValues);
  const looks = useStore(modelling.store, (s) => s.looks);
  const sheet = useStore(modelling.store, (s) => s.sheet);
  const [kind, setKind] = useState<Kind | null>(null);
  const [started, setStarted] = useState<Started | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  // The page listens once. It reads what is going on from here.
  const now = useRef({ kind, started, chosen });
  now.current = { kind, started, chosen };

  const stop = useCallback(() => {
    setKind(null);
    setStarted(null);
    setChosen(null);
  }, []);
  useEffect(() => {
    if (!open) stop();
  }, [open, stop]);
  const remove = useCallback((index: number) => {
    setChosen(null);
    void write(withoutMark(modelling.programSource(), index));
  }, []);

  const onShown = useCallback((page: Document) => {
    const place = (svg: SVGSVGElement, e: PointerEvent): P2 => {
      const m = svg.getScreenCTM()!.inverse();
      return [m.a * e.clientX + m.c * e.clientY + m.e, m.b * e.clientX + m.d * e.clientY + m.f];
    };
    const sheetOf = (e: Event): SVGSVGElement | null => (e.target as Element).closest?.('svg[data-body]') as SVGSVGElement | null;
    const dot = (svg: SVGSVGElement, name: string, p: P2 | null): void => {
      svg.querySelector(`.${name}`)?.remove();
      if (!p) return;
      const c = page.createElementNS('http://www.w3.org/2000/svg', 'circle');
      for (const [k, v] of Object.entries({ class: name, cx: p[0], cy: p[1], r: 1.1, fill: 'none', stroke: '#e0620d', 'stroke-width': 0.5, 'pointer-events': 'none' })) c.setAttribute(k, String(v));
      svg.append(c);
    };
    const mark = (index: number | null): void => {
      for (const g of page.querySelectorAll<SVGGElement>('g[data-mark]')) g.style.opacity = index === null || g.dataset.mark === String(index) ? '' : '0.35';
    };
    // Thin lines are hard to hit, so a mark is taken by its whole box.
    const style = page.createElement('style');
    style.textContent = 'g[data-mark]{pointer-events:bounding-box;cursor:move;user-select:none;-webkit-user-select:none}@media print{.pick-here,.pick-1,.pick-2{display:none}}';
    page.head.append(style);
    let drag: { readonly svg: SVGSVGElement; readonly g: SVGGElement; readonly index: number; readonly from: P2 } | null = null;

    const down = (e: PointerEvent): void => {
      const svg = sheetOf(e);
      if (!svg || e.button !== 0) return;
      const p = place(svg, e);
      const { kind: k, started: s } = now.current;
      if (k === null) {
        const g = (e.target as Element).closest<SVGGElement>('g[data-mark]');
        const index = g ? Number(g.dataset.mark) : null;
        setChosen(index);
        mark(index);
        // Else the browser would select the words, or drag them as text.
        if (g) e.preventDefault();
        if (g && index !== null) drag = { svg, g, index, from: p };
        return;
      }
      e.preventDefault();
      const body = svg.dataset.body!;
      if (s && s.body !== body) return;
      const on = s?.on ?? viewAt(viewsOf(svg), p);
      if (!on) return;
      const have = s?.points ?? [];
      const points = k === 'size' && have.length < 2 ? pointAt(on, p) : have.length === 0 ? (pointAt(on, p) ?? p) : p;
      if (!points || (k === 'size' && have.length === 1 && Math.hypot(points[0] - have[0]![0], points[1] - have[0]![1]) < 0.05)) return;
      const next = [...have, points];
      if (k === 'note' && next.length > 2) return;
      if (next.length < 3) dot(svg, `pick-${next.length}`, points);
      if (k === 'size' && next.length === 3) {
        stop();
        dot(svg, 'pick-here', null);
        void write(withMark(modelling.programSource(), { body, view: on.view, from: inPart(on, next[0]!), to: inPart(on, next[1]!), at: inPart(on, next[2]!) }));
      } else setStarted({ body, on, points: next });
    };
    const move = (e: PointerEvent): void => {
      if (drag) {
        const p = place(drag.svg, e);
        drag.g.setAttribute('transform', `translate(${p[0] - drag.from[0]} ${p[1] - drag.from[1]})`);
        return;
      }
      const svg = sheetOf(e);
      const { kind: k, started: s } = now.current;
      if (!svg || k === null) return;
      const p = place(svg, e);
      const on = s?.on ?? viewAt(viewsOf(svg), p);
      dot(svg, 'pick-here', on && (s?.points.length ?? 0) < (k === 'size' ? 2 : 1) ? pointAt(on, p) : null);
    };
    const up = (e: PointerEvent): void => {
      const d = drag;
      drag = null;
      if (!d) return;
      const p = place(d.svg, e);
      const known = modelling.getState().sheet[d.index];
      const on = viewsOf(d.svg).find((v) => v.view === known?.view);
      const by = [p[0] - d.from[0], p[1] - d.from[1]] as const;
      if (!known || !on || Math.hypot(...by) < 0.5) {
        d.g.removeAttribute('transform');
        return;
      }
      const { span: _, ...rest } = known;
      const to: NewMark = { ...rest, at: [known.at[0] + by[0] / on.scale, known.at[1] - by[1] / on.scale] };
      setChosen(null);
      void write(withMark(modelling.programSource(), to, d.index));
    };
    const key = (e: KeyboardEvent): void => {
      const { kind: k, chosen: c } = now.current;
      if (e.key === 'Escape') {
        if (k === null && c === null) closeDrawing();
        else {
          stop();
          mark(null);
          for (const o of page.querySelectorAll('.pick-here, .pick-1, .pick-2')) o.remove();
        }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && c !== null) remove(c);
    };
    page.addEventListener('pointerdown', down);
    page.addEventListener('pointermove', move);
    page.addEventListener('pointerup', up);
    page.addEventListener('keydown', key);
    return () => {
      page.removeEventListener('pointerdown', down);
      page.removeEventListener('pointermove', move);
      page.removeEventListener('pointerup', up);
      page.removeEventListener('keydown', key);
      style.remove();
    };
  }, [remove, stop]);

  const page = useMemo(
    () => (open ? { ...drawingPage(drawingInput(doc, Object.values(bodies).filter((m) => !hidden.includes(m.bodyId)), params, sheet, looks)), onShown } : null),
    [open, doc, bodies, hidden, params, sheet, looks, onShown],
  );
  if (!page) return null;

  const begin = (k: Kind): void => {
    stop();
    if (kind !== k) setKind(k);
  };
  const step = started?.points.length ?? 0;
  const tools = (
    <div
      className="sheet-tools" role="group" aria-label="Your own sizes and notes"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || (kind === null && chosen === null)) return;
        e.stopPropagation();
        stop();
      }}
    >
      <button type="button" className="btn" aria-pressed={kind === 'size'} data-testid="sheet-size" onClick={() => begin('size')}>Add a size</button>
      <button type="button" className="btn" aria-pressed={kind === 'note'} data-testid="sheet-note" onClick={() => begin('note')}>Add a note</button>
      {chosen !== null ? <button type="button" className="btn" data-testid="sheet-remove" onClick={() => remove(chosen)}>Remove</button> : null}
      {kind === 'note' && started && step === 2 ? (
        <input
          autoFocus className="dialog-input" aria-label="Words of the note" placeholder="Words of the note" maxLength={120} data-testid="sheet-words"
          onKeyDown={(e) => {
            const text = e.currentTarget.value.trim();
            if (e.key !== 'Enter' || text === '') return;
            const [to, at] = started.points as [P2, P2];
            const mark: NewMark = { body: started.body, view: started.on.view, to: inPart(started.on, to), at: inPart(started.on, at), text };
            stop();
            void write(withMark(modelling.programSource(), mark));
          }}
        />
      ) : (
        <span className="muted" role="status">{kind ? SAY[kind][step] : chosen !== null ? 'Drag it to another place, or remove it.' : sheet.length > 0 ? 'Drag your own sizes and notes to move them.' : ''}</span>
      )}
    </div>
  );
  return createPortal(<PageDialog page={page} onClose={closeDrawing} tools={tools} />, document.body);
}
