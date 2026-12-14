import type { Vec3 } from '../../src/viewport/camera-math';

/**
 * Accumulates vertices and triangles for a hand-built fixture. Each triangle is
 * wound so that its geometric normal agrees with the normal the caller wants,
 * so fixtures cannot ship inside-out faces by mistake.
 */
export class TriangleSink {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly indices: number[] = [];

  vertex(p: Vec3, n: Vec3): number {
    const i = this.positions.length / 3;
    this.positions.push(p[0], p[1], p[2]);
    this.normals.push(n[0], n[1], n[2]);
    return i;
  }

  triangle(a: number, b: number, c: number, desired: Vec3): void {
    const pa = this.at(a);
    const pb = this.at(b);
    const pc = this.at(c);
    const ux = pb[0] - pa[0];
    const uy = pb[1] - pa[1];
    const uz = pb[2] - pa[2];
    const vx = pc[0] - pa[0];
    const vy = pc[1] - pa[1];
    const vz = pc[2] - pa[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const agree = nx * desired[0] + ny * desired[1] + nz * desired[2];
    if (agree < 0) this.indices.push(a, c, b);
    else this.indices.push(a, b, c);
  }

  private at(i: number): Vec3 {
    return [this.positions[i * 3]!, this.positions[i * 3 + 1]!, this.positions[i * 3 + 2]!];
  }
}
