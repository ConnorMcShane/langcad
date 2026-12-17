// How a measured value is written: shown to 3 decimals in the app's own length format, copied at full precision.
import type { Readout } from '@cad/document';
import { formatMm } from '../modelling/length-input';

const SUFFIX: Record<Readout['unit'], string> = { mm: ' mm', mm2: ' mm²', deg: '°' };

/** The value as shown in the Properties panel: "60 mm", "2287 mm²", "90°". */
export function showReadout(r: Readout): string {
  return `${formatMm(Number(r.value.toFixed(3)))}${SUFFIX[r.unit]}`;
}

/** The value as copied: full precision with its unit, so a paste carries what the kernel gave. */
export function copyReadout(r: Readout): string {
  return `${formatMm(r.value)}${SUFFIX[r.unit]}`;
}
