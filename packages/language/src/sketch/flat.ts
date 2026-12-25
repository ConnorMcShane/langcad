// The curves of a sketch as plain numbers in its plane, in mm: what a solver takes, and what outlines are found from.

export type FlatEntity =
  | { readonly id: string; readonly kind: 'point'; readonly x: number; readonly y: number; readonly construction?: boolean }
  | { readonly id: string; readonly kind: 'line'; readonly start: string; readonly end: string; readonly construction?: boolean }
  | { readonly id: string; readonly kind: 'circle'; readonly center: string; readonly radius: number; readonly construction?: boolean }
  | { readonly id: string; readonly kind: 'arc'; readonly center: string; readonly start: string; readonly end: string; readonly construction?: boolean }
  | { readonly id: string; readonly kind: 'spline'; readonly controlPoints: readonly string[]; readonly construction?: boolean }
  /** P8-07. An ellipse about `center` (a point of the sketch). Radii in mm; `rotation` in radians. Its shape has no equation yet. */
  | { readonly id: string; readonly kind: 'ellipse'; readonly center: string; readonly majorRadius: number; readonly minorRadius: number; readonly rotation: number; readonly construction?: boolean };
