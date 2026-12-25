// Wavefront OBJ writer and reader (P7-05). OBJ has no unit or up-axis field, so the file says both in its header: the numbers
// are millimetres and Z is up, as in the model. Each body is one object, named after the body. Vertices are written as they
// come from the kernel, so each triangle is kept as it is. The reader reads the file back by its own rules.
import { checkMesh, MeshFormatError, type MeshPart } from './mesh';

export const OBJ_UNIT_NOTE = 'Units: millimetres. OBJ has no unit field, so the numbers are mm, as in the model.';
export const OBJ_UP_NOTE = 'Up axis: Z, as in the model.';

/** Formats a coordinate in the fewest digits that keep 9 significant figures, so a part reads back to within 1e-6 mm. */
function num(v: number): string {
  return String(Number(v.toPrecision(9)));
}

/** A name the file can hold on one line: control characters become spaces, the ends are trimmed. */
export function objName(name: string): string {
  // eslint-disable-next-line no-control-regex
  return name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() || 'Part';
}

/** Writes the parts as one OBJ text. Object numbering is global in OBJ, so each part's indices are offset by the vertices before it. */
export function writeObj(parts: readonly MeshPart[], options: { title: string; generator: string }): Uint8Array {
  if (parts.length === 0) throw new MeshFormatError('There are no parts to write.');
  parts.forEach(checkMesh);
  const lines: string[] = [
    `# ${objName(options.generator)} export: Wavefront OBJ`,
    `# ${objName(options.title)}`,
    `# ${OBJ_UNIT_NOTE}`,
    `# ${OBJ_UP_NOTE}`,
  ];
  let offset = 0;
  for (const part of parts) {
    lines.push(`o ${objName(part.name)}`);
    const vertices = part.positions.length / 3;
    for (let v = 0; v < vertices; v++) {
      lines.push(`v ${num(part.positions[v * 3]!)} ${num(part.positions[v * 3 + 1]!)} ${num(part.positions[v * 3 + 2]!)}`);
    }
    for (let v = 0; v < vertices; v++) {
      lines.push(`vn ${num(part.normals[v * 3]!)} ${num(part.normals[v * 3 + 1]!)} ${num(part.normals[v * 3 + 2]!)}`);
    }
    for (let t = 0; t < part.indices.length; t += 3) {
      const a = part.indices[t]! + offset + 1;
      const b = part.indices[t + 1]! + offset + 1;
      const c = part.indices[t + 2]! + offset + 1;
      lines.push(`f ${a}//${a} ${b}//${b} ${c}//${c}`);
    }
    offset += vertices;
  }
  return new TextEncoder().encode(lines.join('\n') + '\n');
}

/** A part read back from an OBJ file, in the file's own frame: millimetres, Z up. */
export interface ObjPart {
  readonly name: string;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
}

export interface ObjFile {
  readonly parts: readonly ObjPart[];
  /** The header's unit note, as the file states it. */
  readonly unitNote: string | null;
}

/** Reads an OBJ text back: objects, vertices, normals and triangular faces. Other statements are ignored, as a reader may. */
export function readObj(bytes: Uint8Array): ObjFile {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const allPositions: number[] = [];
  const allNormals: number[] = [];
  const objects: { name: string; faces: [number, number, number][] }[] = [];
  let unitNote: string | null = null;
  let current: { name: string; faces: [number, number, number][] } | null = null;

  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '') continue;
    if (line.startsWith('#')) {
      if (line.includes('Units:')) unitNote = line.slice(1).trim();
      continue;
    }
    const [kind, ...rest] = line.split(/\s+/);
    if (kind === 'o') {
      current = { name: line.slice(1).trim(), faces: [] };
      objects.push(current);
    } else if (kind === 'v') {
      const [x, y, z] = rest.map(Number);
      if (rest.length < 3 || ![x, y, z].every(Number.isFinite)) throw new MeshFormatError('A vertex line does not have three numbers.');
      allPositions.push(x!, y!, z!);
    } else if (kind === 'vn') {
      const [x, y, z] = rest.map(Number);
      if (rest.length < 3 || ![x, y, z].every(Number.isFinite)) throw new MeshFormatError('A normal line does not have three numbers.');
      allNormals.push(x!, y!, z!);
    } else if (kind === 'f') {
      if (!current) throw new MeshFormatError('A face comes before any object.');
      if (rest.length !== 3) throw new MeshFormatError('A face is not a triangle; this reader reads triangles only.');
      const ids = rest.map((token) => {
        const v = Number(token.split('/')[0]);
        if (!Number.isInteger(v) || v < 1) throw new MeshFormatError(`A face refers to a vertex that is not valid: ${token}.`);
        return v - 1;
      }) as [number, number, number];
      current.faces.push(ids);
    }
  }
  if (allPositions.length === 0) throw new MeshFormatError('The OBJ file has no vertices.');

  const parts: ObjPart[] = objects.map((object) => {
    // Each object's faces are re-indexed from 0, so the part reads as a mesh of its own.
    const local = new Map<number, number>();
    const positions: number[] = [];
    const normals: number[] = [];
    const indices: number[] = [];
    for (const face of object.faces) {
      for (const global of face) {
        let index = local.get(global);
        if (index === undefined) {
          if (global * 3 + 2 >= allPositions.length) throw new MeshFormatError('A face refers to a vertex that does not exist.');
          index = positions.length / 3;
          local.set(global, index);
          positions.push(allPositions[global * 3]!, allPositions[global * 3 + 1]!, allPositions[global * 3 + 2]!);
          if (allNormals.length > global * 3 + 2) normals.push(allNormals[global * 3]!, allNormals[global * 3 + 1]!, allNormals[global * 3 + 2]!);
          else normals.push(0, 0, 0);
        }
        indices.push(index);
      }
    }
    return {
      name: object.name,
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      indices: new Uint32Array(indices),
    };
  });
  return { parts, unitNote };
}
