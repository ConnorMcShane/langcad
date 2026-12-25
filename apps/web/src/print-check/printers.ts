// Home printers to choose from, with the largest part each prints (mm). From the makers' pages and comparison pages, read on
// 2026-12-25. Any other printer: type its size.
import { MATERIALS } from '@cad/document';
import type { Printer } from '@cad/engine/printer';
import type { PrintBed, PrintSettings } from './print-checks';

export const PRINTERS: readonly { readonly id: string; readonly name: string; readonly bed: PrintBed }[] = [
  { id: 'a1-mini', name: 'Bambu Lab A1 mini', bed: { x: 180, y: 180, z: 180 } },
  { id: 'bambu-256', name: 'Bambu Lab A1 or P1S', bed: { x: 256, y: 256, z: 256 } },
  { id: 'h2d', name: 'Bambu Lab H2D, one nozzle', bed: { x: 325, y: 320, z: 325 } },
  { id: 'ender-3-v3-se', name: 'Creality Ender-3 V3 SE', bed: { x: 220, y: 220, z: 250 } },
  { id: 'k1-max', name: 'Creality K1 Max', bed: { x: 300, y: 300, z: 300 } },
  { id: 'mk4s', name: 'Prusa MK4S', bed: { x: 250, y: 210, z: 220 } },
  { id: 'core-one', name: 'Prusa CORE One', bed: { x: 250, y: 220, z: 270 } },
];

/** What a home printer prints with. */
export const FILAMENTS = Object.entries(MATERIALS).flatMap(([id, m]) => (m.printed ? [{ id, label: m.label }] : []));

/** The printer with exactly this size, if the list has it. */
export const printerOf = (bed: PrintBed) => PRINTERS.find((p) => p.bed.x === bed.x && p.bed.y === bed.y && p.bed.z === bed.z);

/** The printer as the assistant hears of it. */
export const printerFor = (s: PrintSettings): Printer => ({ name: printerOf(s.bed)?.name ?? 'printer of the person', bed: s.bed, filament: s.filament });
