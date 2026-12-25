// The words, the height and the rotation of the text that is selected in the sketch. Enter or leaving a box applies it, Escape takes
// it back. What is refused goes back to what the text has; the sketch box says why.
import { useEffect, useRef, useState } from 'react';
import { sketchMode } from './index';
import type { SketchModeState } from './sketch-mode';

type Selected = NonNullable<SketchModeState['selectedText']>;

const degrees = (radians: number): string => String(Number(((radians * 180) / Math.PI).toFixed(4)));

function Box({ label, name, value, numeric, onApply }: { label: string; name: string; value: string; numeric?: boolean; onApply: (text: string) => boolean }) {
  const [draft, setDraft] = useState(value);
  /** What was asked for last, so that Enter and then leaving the box is one change. */
  const asked = useRef(value);
  useEffect(() => {
    setDraft(value);
    asked.current = value;
  }, [value]);
  const apply = (): void => {
    if (draft === asked.current) return;
    asked.current = draft;
    if (onApply(draft)) return;
    asked.current = value;
    setDraft(value);
  };
  return (
    <label>
      {label}
      <input
        aria-label={name}
        inputMode={numeric ? 'decimal' : undefined}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={apply}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== 'Escape') return;
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'Enter') apply();
          else setDraft(value);
        }}
      />
    </label>
  );
}

export function TextProperties({ text }: { text: Selected }) {
  const { value, height, rotation, align } = text;
  const edit = (patch: Partial<Pick<Selected, 'value' | 'height' | 'rotation' | 'align'>>): boolean => sketchMode.editSelectedText({ value, height, rotation, align, ...patch });
  const number = (s: string): number => (s.trim() === '' ? NaN : Number(s.replace(',', '.')));
  return (
    <div className="sketch-text-properties" role="group" aria-label="Text properties">
      <Box label="Text" name="Text value" value={value} onApply={(s) => edit({ value: s })} />
      <div className="sketch-text-property-row">
        <Box label="Height (mm)" name="Text height" numeric value={String(height)} onApply={(s) => edit({ height: number(s) })} />
        <Box label="Rotation (°)" name="Text rotation" numeric value={degrees(rotation)} onApply={(s) => edit({ rotation: (number(s) * Math.PI) / 180 })} />
      </div>
      <label>
        Its point is at the
        <select aria-label="Text alignment" value={align} onChange={(e) => edit({ align: e.target.value as Selected['align'] })}>
          <option value="left">Start of the text</option>
          <option value="center">Middle of the text</option>
          <option value="right">End of the text</option>
        </select>
      </label>
      <span className="sketch-text-font">Font: {text.font}</span>
    </div>
  );
}
