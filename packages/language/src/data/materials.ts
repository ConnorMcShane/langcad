// The materials and the colours a part can have. The density is the usual value of the solid material, in grams per cm3: good for
// an estimate of a weight, and makes differ by a few percent. A printed part with infill weighs less.

export interface Material {
  readonly label: string;
  /** Grams per cm3. */
  readonly density: number;
  /** The colour it has by itself. A filament comes in every colour, so it has none. */
  readonly color?: string;
  readonly printed?: true;
}

export const MATERIALS: Readonly<Record<string, Material>> = {
  pla: { label: 'PLA', density: 1.24, printed: true },
  petg: { label: 'PETG', density: 1.27, printed: true },
  abs: { label: 'ABS', density: 1.04, printed: true },
  asa: { label: 'ASA', density: 1.07, printed: true },
  tpu: { label: 'TPU (flexible)', density: 1.21, printed: true },
  nylon: { label: 'Nylon', density: 1.14, printed: true },
  pc: { label: 'Polycarbonate', density: 1.2, printed: true },
  acrylic: { label: 'Acrylic', density: 1.19 },
  plywood: { label: 'Plywood', density: 0.65, color: '#d2ab74' },
  aluminium: { label: 'Aluminium', density: 2.7, color: '#c3c8ce' },
  steel: { label: 'Steel', density: 7.85, color: '#8f979f' },
  brass: { label: 'Brass', density: 8.5, color: '#cda84a' },
};

export const COLOURS: Readonly<Record<string, string>> = {
  white: '#f2f2ee',
  silver: '#c3c8ce',
  grey: '#8b9097',
  black: '#33363b',
  red: '#cf3f3a',
  orange: '#ea7f2e',
  yellow: '#efc736',
  green: '#4a9e5c',
  blue: '#3b73c4',
  purple: '#8259b5',
  pink: '#e58aae',
  brown: '#8a5d3f',
};

/** Red, green and blue of '#rrggbb', each 0 to 255. */
export function rgbOf(hex: string): readonly [number, number, number] {
  const x = Number.parseInt(hex.slice(1), 16);
  return [(x >> 16) & 255, (x >> 8) & 255, x & 255];
}

/** What a volume weighs in a material, in grams. */
export const gramsOf = (mm3: number, material: string): number | undefined => {
  const m = MATERIALS[material];
  return m && (mm3 / 1000) * m.density;
};
