// Files for the import tests, made here (no downloads): a binary STL cube, an open STL cube, and a STEP file of two named
// solids in inches written by OCCT's own XCAF writer.

export function cubeStl(side: number, origin: readonly [number, number, number] = [0, 0, 0], open = false): Uint8Array {
  const p = (x: number, y: number, z: number): number[] => [origin[0] + x * side, origin[1] + y * side, origin[2] + z * side];
  const quads = [
    [p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0)],
    [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)],
    [p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)],
    [p(0, 1, 0), p(0, 1, 1), p(1, 1, 1), p(1, 1, 0)],
    [p(0, 0, 0), p(0, 0, 1), p(0, 1, 1), p(0, 1, 0)],
    [p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)],
  ];
  const tris: number[][][] = [];
  for (const [a, b, c, d] of quads) tris.push([a!, b!, c!], [a!, c!, d!]);
  const used = open ? tris.slice(0, tris.length - 2) : tris;
  const out = new Uint8Array(84 + 50 * used.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(80, used.length, true);
  used.forEach((t, i) => {
    const o = 84 + 50 * i;
    const u = [t[1]![0]! - t[0]![0]!, t[1]![1]! - t[0]![1]!, t[1]![2]! - t[0]![2]!];
    const w = [t[2]![0]! - t[0]![0]!, t[2]![1]! - t[0]![1]!, t[2]![2]! - t[0]![2]!];
    const n = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
    const len = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
    [...n.map((x) => x / len), ...t.flat()].forEach((v, c) => dv.setFloat32(o + 4 * c, v, true));
  });
  return out;
}

/** Two named, coloured boxes in inches: a 2 x 1 x 0.5 in block and a 0.25 in pin. */
export async function stepInchesNamed(): Promise<Uint8Array> {
  const { OcctKernel } = await import('occt-wasm');
  const k = await OcctKernel.init();
  const doc = k.createXCAFDocument();
  doc.addShape(k.makeBox(50.8, 25.4, 12.7), { name: 'Block', color: [1, 0, 0] });
  doc.addShape(k.translate(k.makeBox(6.35, 6.35, 6.35), 76.2, 0, 0), { name: 'Pin', color: [0, 0, 1] });
  return new TextEncoder().encode(doc.exportSTEP({ unit: 'inch' }));
}

/** A cube, and a loose sheet beside it, as other programs often leave in a file. */
export async function stepWithSheet(): Promise<Uint8Array> {
  const { OcctKernel } = await import('occt-wasm');
  const k = await OcctKernel.init();
  const doc = k.createXCAFDocument();
  doc.addShape(k.makeBox(10, 10, 10), { name: 'Cube' });
  doc.addShape(k.translate(k.makeRectangle(8, 8), 0, 0, 30), { name: 'Sheet' });
  return new TextEncoder().encode(doc.exportSTEP({ unit: 'mm' }));
}
