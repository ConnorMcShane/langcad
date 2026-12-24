import { describe, expect, it } from 'vitest';
import { bodyWithFaces, svgFiles } from './drawing';

describe('drawings in the app', () => {
  it('one part is one SVG file, more parts are a zip', async () => {
    const svg = '<svg x="1">\n<text>A</text></svg>';
    const one = await svgFiles('My clamp', ['Upper half'], `<html>${svg}</html>`);
    expect(one).toMatchObject({ name: 'Upper-half.svg', type: 'image/svg+xml' });
    expect(new TextDecoder().decode(one.bytes)).toBe(svg);
    const two = await svgFiles('My clamp', ['A', 'A'], `<html>${svg}${svg}</html>`);
    expect(two.name).toBe('My-clamp-drawings.zip');
    expect(new TextDecoder('latin1').decode(two.bytes)).toMatch(/1-A\.svg[\s\S]*2-A\.svg/);
  });

  it('gives each face its own points', () => {
    const body = bodyWithFaces({
      positions: Float32Array.from({ length: 18 }, (_, i) => i), normals: new Float32Array(18), indices: Uint32Array.from([0, 1, 2, 5, 4, 3]),
      faces: [{ firstTriangle: 0, triangleCount: 1 }, { firstTriangle: 1, triangleCount: 1 }] as never, edges: [], edgePoints: new Float32Array(0),
    });
    expect([...body.faces[1]!.positions]).toEqual([15, 16, 17, 12, 13, 14, 9, 10, 11]);
    expect([...body.faces[1]!.indices]).toEqual([0, 1, 2]);
  });
});
