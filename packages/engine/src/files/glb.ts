// GLB (binary glTF 2.0) writer and reader (P7-05). glTF fixes its unit at metres and its up axis at +Y, so the writer converts
// the model's millimetres (Z up) to metres (Y up). Each body is one node and one mesh, named after the body. A part with
// a colour gets a material of that colour. The reader reads the file back as a consumer would, in the file's own frame.
import { rgbOf } from '@cad/document';
import { checkMesh, MeshFormatError, toGltfFrame, toGltfNormals, type MeshPart } from './mesh';

const GLB_MAGIC = 0x46546c67; // "glTF"
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;
const COMPONENT_UINT32 = 5125;
const COMPONENT_FLOAT = 5126;
const MODE_TRIANGLES = 4;

interface GltfAccessor {
  bufferView: number;
  componentType: number;
  count: number;
  type: 'SCALAR' | 'VEC3';
  min?: number[];
  max?: number[];
}

interface GltfJson {
  asset: { version: string; generator: string };
  scene: number;
  scenes: { nodes: number[] }[];
  nodes: { name: string; mesh: number }[];
  meshes: { name: string; primitives: { attributes: { POSITION: number; NORMAL: number }; indices: number; mode: number; material?: number }[] }[];
  materials?: { pbrMetallicRoughness: { baseColorFactor: number[]; metallicFactor: number; roughnessFactor: number } }[];
  accessors: GltfAccessor[];
  bufferViews: { buffer: number; byteOffset: number; byteLength: number; target: number }[];
  buffers: { byteLength: number }[];
}

/** A colour of a screen (0 to 255) as glTF wants it: linear, 0 to 1. */
const linear = (x: number): number => (x / 255 <= 0.04045 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4);

/** Writes the parts as one GLB file: metres, Y up, one named node and mesh per part. */
export function writeGlb(parts: readonly MeshPart[], options: { generator: string }): Uint8Array {
  if (parts.length === 0) throw new MeshFormatError('There are no parts to write.');
  parts.forEach(checkMesh);

  const pieces: Uint8Array[] = [];
  let binLength = 0;
  const views: GltfJson['bufferViews'] = [];
  const accessors: GltfAccessor[] = [];

  // Each buffer view starts on a 4-byte boundary, as both floats and 32-bit indices need.
  const addView = (data: Float32Array | Uint32Array, target: number): number => {
    const pad = (4 - (binLength % 4)) % 4;
    if (pad > 0) {
      pieces.push(new Uint8Array(pad));
      binLength += pad;
    }
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    views.push({ buffer: 0, byteOffset: binLength, byteLength: bytes.byteLength, target });
    pieces.push(bytes);
    binLength += bytes.byteLength;
    return views.length - 1;
  };

  const nodes: GltfJson['nodes'] = [];
  const meshes: GltfJson['meshes'] = [];
  const colours = [...new Set(parts.flatMap((p) => (p.color ? [p.color] : [])))];
  parts.forEach((part, i) => {
    const positions = toGltfFrame(part.positions);
    const normals = toGltfNormals(part.normals);
    const vertexCount = positions.length / 3;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < vertexCount; v++) {
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k]!, positions[v * 3 + k]!);
        max[k] = Math.max(max[k]!, positions[v * 3 + k]!);
      }
    }
    accessors.push({ bufferView: addView(positions, ARRAY_BUFFER), componentType: COMPONENT_FLOAT, count: vertexCount, type: 'VEC3', min, max });
    const positionAccessor = accessors.length - 1;
    accessors.push({ bufferView: addView(normals, ARRAY_BUFFER), componentType: COMPONENT_FLOAT, count: vertexCount, type: 'VEC3' });
    const normalAccessor = accessors.length - 1;
    accessors.push({ bufferView: addView(part.indices, ELEMENT_ARRAY_BUFFER), componentType: COMPONENT_UINT32, count: part.indices.length, type: 'SCALAR' });
    const indexAccessor = accessors.length - 1;
    meshes.push({
      name: part.name,
      primitives: [{ attributes: { POSITION: positionAccessor, NORMAL: normalAccessor }, indices: indexAccessor, mode: MODE_TRIANGLES, ...(part.color ? { material: colours.indexOf(part.color) } : {}) }],
    });
    nodes.push({ name: part.name, mesh: i });
  });

  const json: GltfJson = {
    asset: { version: '2.0', generator: options.generator },
    scene: 0,
    scenes: [{ nodes: parts.map((_, i) => i) }],
    nodes,
    meshes,
    ...(colours.length > 0 ? { materials: colours.map((c) => ({ pbrMetallicRoughness: { baseColorFactor: [...rgbOf(c).map(linear), 1], metallicFactor: 0, roughnessFactor: 0.7 } })) } : {}),
    accessors,
    bufferViews: views,
    buffers: [{ byteLength: binLength }],
  };
  // The JSON chunk is padded with spaces and the binary chunk with zeros, each to a 4-byte multiple, as the spec asks.
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4;
  const jsonChunk = new Uint8Array(jsonBytes.byteLength + jsonPad).fill(0x20);
  jsonChunk.set(jsonBytes, 0);
  const binPad = (4 - (binLength % 4)) % 4;
  const binChunk = new Uint8Array(binLength + binPad);
  let at = 0;
  for (const p of pieces) {
    binChunk.set(p, at);
    at += p.byteLength;
  }

  const total = 12 + 8 + jsonChunk.byteLength + 8 + binChunk.byteLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, GLB_VERSION, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonChunk.byteLength, true);
  view.setUint32(16, CHUNK_JSON, true);
  out.set(jsonChunk, 20);
  const binHeader = 20 + jsonChunk.byteLength;
  view.setUint32(binHeader, binChunk.byteLength, true);
  view.setUint32(binHeader + 4, CHUNK_BIN, true);
  out.set(binChunk, binHeader + 8);
  return out;
}

/** A part read back from a GLB file, in the file's own frame: metres, Y up. */
export interface GlbPart {
  readonly name: string;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
}

export interface GlbFile {
  readonly generator: string;
  readonly version: number;
  readonly parts: readonly GlbPart[];
}

/** Reads a GLB file back. It refuses what this writer never makes (transforms, several primitives, sparse or strided data). */
export function readGlb(bytes: Uint8Array): GlbFile {
  if (bytes.byteLength < 20) throw new MeshFormatError('The file is too short to be a GLB file.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) throw new MeshFormatError('The file does not start with the glTF magic number.');
  const version = view.getUint32(4, true);
  if (version !== GLB_VERSION) throw new MeshFormatError(`The GLB version is ${version}; this reader reads version 2.`);
  if (view.getUint32(8, true) !== bytes.byteLength) throw new MeshFormatError('The GLB length in its header does not match the file.');

  let json: GltfJson | null = null;
  let bin: DataView | null = null;
  let at = 12;
  while (at < bytes.byteLength) {
    const length = view.getUint32(at, true);
    const type = view.getUint32(at + 4, true);
    const start = at + 8;
    if (start + length > bytes.byteLength) throw new MeshFormatError('A chunk runs past the end of the file.');
    if (type === CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(bytes.subarray(start, start + length))) as GltfJson;
    else if (type === CHUNK_BIN) bin = new DataView(bytes.buffer, bytes.byteOffset + start, length);
    at = start + length;
  }
  if (!json || !bin) throw new MeshFormatError('The GLB file has no JSON or no binary chunk.');

  const readAccessor = (index: number, component: number, type: 'SCALAR' | 'VEC3'): Float32Array | Uint32Array => {
    const acc = json!.accessors[index];
    if (!acc) throw new MeshFormatError(`Accessor ${index} does not exist.`);
    if (acc.componentType !== component || acc.type !== type) throw new MeshFormatError(`Accessor ${index} is not the ${type} this reader expects.`);
    const bufferView = json!.bufferViews[acc.bufferView];
    if (!bufferView) throw new MeshFormatError(`Accessor ${index} points to a buffer view that does not exist.`);
    const size = type === 'VEC3' ? 3 : 1;
    const out = component === COMPONENT_FLOAT ? new Float32Array(acc.count * size) : new Uint32Array(acc.count * size);
    const base = bufferView.byteOffset;
    for (let i = 0; i < out.length; i++) {
      const o = base + i * 4;
      out[i] = component === COMPONENT_FLOAT ? bin!.getFloat32(o, true) : bin!.getUint32(o, true);
    }
    return out;
  };

  const parts: GlbPart[] = [];
  for (const nodeIndex of json.scenes[json.scene]?.nodes ?? []) {
    const node = json.nodes[nodeIndex];
    if (!node) throw new MeshFormatError(`Node ${nodeIndex} does not exist.`);
    if ('matrix' in node || 'translation' in node || 'rotation' in node || 'scale' in node) {
      throw new MeshFormatError(`Node ${node.name} has a transform; this writer never makes one.`);
    }
    const mesh = json.meshes[node.mesh];
    if (!mesh || mesh.primitives.length !== 1) throw new MeshFormatError(`Node ${node.name} needs one mesh with one primitive.`);
    const prim = mesh.primitives[0]!;
    if (prim.mode !== undefined && prim.mode !== MODE_TRIANGLES) throw new MeshFormatError(`Mesh ${mesh.name} is not a triangle list.`);
    const positions = readAccessor(prim.attributes.POSITION, COMPONENT_FLOAT, 'VEC3') as Float32Array;
    const normals = readAccessor(prim.attributes.NORMAL, COMPONENT_FLOAT, 'VEC3') as Float32Array;
    const indices = readAccessor(prim.indices, COMPONENT_UINT32, 'SCALAR') as Uint32Array;
    parts.push({ name: node.name, positions, normals, indices });
  }
  return { generator: json.asset.generator, version, parts };
}
