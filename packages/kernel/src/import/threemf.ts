/**
 * Reads the triangles of a 3MF package (3D Manufacturing Format, core specification). Each build item becomes one mesh
 * object, with its components flattened and every transform applied. Triangles are counted before any are stored, so a
 * package over the limit is refused without its geometry being built. A reference to another file (a production
 * extension path) is refused in words, never followed.
 */
import { InputError, listZip, readZipEntry } from './zip.js';
import { childNamed, childrenNamed, localName, parseXml, type XmlElement } from './xml.js';
import { MAX_COMPONENT_DEPTH, MAX_MESH_TRIANGLES, triangleCountSentence } from './limits.js';
import { IDENTITY_AFFINE, mulAffine, type Affine } from './affine.js';

export type ThreeMfUnit = 'mm' | 'cm' | 'm' | 'in';

export interface MeshObject {
  /** The object's name in the package, or a generic one. */
  readonly name: string;
  /** Nine numbers per triangle (three corners of x, y, z), in the file's own unit, with the build transform applied. */
  readonly triangles: Float64Array;
  readonly triangleCount: number;
}

export interface ThreeMfModel {
  /** The unit the package declares. The 3MF default is millimetre, used when it says nothing. */
  readonly units: ThreeMfUnit;
  readonly objects: readonly MeshObject[];
  readonly triangleCount: number;
}

const MODEL_REL = 'http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel';
const DEFAULT_MODEL_PART = '3D/3dmodel.model';

/** Maps the 3MF unit attribute onto the units the app imports. Micron and foot are refused rather than guessed. */
export function threeMfUnit(name: string | undefined): ThreeMfUnit {
  switch (name ?? 'millimeter') {
    case 'millimeter':
      return 'mm';
    case 'centimeter':
      return 'cm';
    case 'meter':
      return 'm';
    case 'inch':
      return 'in';
    default:
      throw new InputError(`This 3MF declares its unit as ${name}. Only millimetre, centimetre, metre and inch can be imported.`);
  }
}

/** A 3MF transform: twelve numbers, row-major, the translation last (m9, m10, m11). A point is taken as a row vector. */
type Matrix = Affine;

function parseTransform(v: string | undefined): Matrix {
  if (v === undefined) return IDENTITY_AFFINE;
  const parts = v.trim().split(/\s+/).map((x) => Number(x));
  if (parts.length !== 12 || parts.some((x) => !Number.isFinite(x))) throw new InputError('A transform in the model file does not hold twelve numbers.');
  return parts;
}

function determinant(m: Matrix): number {
  return m[0]! * (m[4]! * m[8]! - m[5]! * m[7]!) - m[1]! * (m[3]! * m[8]! - m[5]! * m[6]!) + m[2]! * (m[3]! * m[7]! - m[4]! * m[6]!);
}

function num(v: string | undefined, what: string): number {
  if (v === undefined || v.trim() === '') throw new InputError(`The model file is missing ${what}.`);
  const n = Number(v);
  if (!Number.isFinite(n)) throw new InputError(`The model file has a value that is not a number for ${what}.`);
  return n;
}

function intAttr(v: string | undefined, what: string): number {
  const n = num(v, what);
  if (!Number.isInteger(n) || n < 0) throw new InputError(`The model file has a bad ${what}.`);
  return n;
}

function text(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new InputError('The model file is not valid UTF-8 text.');
  }
}

/** Reads a 3MF package. Throws InputError with a sentence for the user on any problem. */
export async function readThreeMf(bytes: Uint8Array): Promise<ThreeMfModel> {
  const listing = listZip(bytes);
  let modelPart = DEFAULT_MODEL_PART;
  const relsEntry = listing.entries.get('_rels/.rels');
  if (relsEntry) {
    const rels = parseXml(text(await readZipEntry(bytes, relsEntry)));
    const rel = childrenNamed(rels, 'Relationship').find((r) => r.attrs.Type === MODEL_REL);
    if (rel?.attrs.Target) modelPart = rel.attrs.Target.replace(/^\/+/, '');
  }
  const entry = listing.entries.get(modelPart) ?? listing.entries.get(DEFAULT_MODEL_PART);
  if (!entry) throw new InputError('The package has no 3D model part (3D/3dmodel.model).');
  const root = parseXml(text(await readZipEntry(bytes, entry)));
  if (root.name.split(':').pop() !== 'model') throw new InputError('The model part does not start with a model element.');
  const units = threeMfUnit(root.attrs.unit);

  const resources = childNamed(root, 'resources');
  const build = childNamed(root, 'build');
  if (!build) throw new InputError('The model has no build section, so it holds no part to import.');
  const byId = new Map<string, XmlElement>();
  for (const o of resources ? childrenNamed(resources, 'object') : []) {
    if (o.attrs.id !== undefined) byId.set(String(intAttr(o.attrs.id, 'object number')), o);
  }
  const items = childrenNamed(build, 'item');
  if (items.length === 0) throw new InputError('The model has no part in its build section.');

  // Counted first, so a package over the limit is refused before any triangle is stored.
  let total = 0;
  for (const item of items) {
    total += countTriangles(itemTarget(item, byId), byId, 0, new Set());
    if (total > MAX_MESH_TRIANGLES) {
      throw new InputError(`The model has ${triangleCountSentence(total)}. The limit is ${triangleCountSentence(MAX_MESH_TRIANGLES)}. Reduce the mesh and import it again.`, 'IMPORT_TOO_LARGE');
    }
  }
  if (total === 0) throw new InputError('The model has no triangles in its build section.');

  const objects: MeshObject[] = [];
  for (const item of items) {
    const target = itemTarget(item, byId);
    const out: number[] = [];
    emit(target, parseTransform(item.attrs.transform), 0, new Set([target.attrs.id ?? '']), out, byId);
    const name = target.attrs.name ?? `Object ${target.attrs.id ?? objects.length + 1}`;
    objects.push({ name, triangles: new Float64Array(out), triangleCount: out.length / 9 });
  }
  return { units, objects, triangleCount: total };
}

/** A production-extension path (p:path) names another file in the package. Such a reference is refused, never followed. */
function hasExternalPath(el: XmlElement): boolean {
  return Object.keys(el.attrs).some((k) => localName(k) === 'path');
}

function itemTarget(item: XmlElement, byId: Map<string, XmlElement>): XmlElement {
  if (hasExternalPath(item)) throw new InputError('A build item refers to another file in the package. Only the model itself can be imported.');
  const id = String(intAttr(item.attrs.objectid, 'build item object number'));
  const target = byId.get(id);
  if (!target) throw new InputError(`A build item refers to object ${id}, which is not in the model.`);
  return target;
}

function countTriangles(obj: XmlElement, byId: Map<string, XmlElement>, depth: number, stack: Set<string>): number {
  if (depth > MAX_COMPONENT_DEPTH) throw new InputError('An object in the model is nested too deeply.');
  const mesh = childNamed(obj, 'mesh');
  if (mesh) {
    const tris = childNamed(mesh, 'triangles');
    return tris ? childrenNamed(tris, 'triangle').length : 0;
  }
  const comps = childNamed(obj, 'components');
  if (!comps) return 0;
  let n = 0;
  for (const c of childrenNamed(comps, 'component')) {
    if (hasExternalPath(c)) throw new InputError('A component refers to another file in the package. Only the model itself can be imported.');
    const id = String(intAttr(c.attrs.objectid, 'component object number'));
    const target = byId.get(id);
    if (!target) throw new InputError(`A component refers to object ${id}, which is not in the model.`);
    if (stack.has(id)) throw new InputError('An object in the model refers to itself.');
    stack.add(id);
    n += countTriangles(target, byId, depth + 1, stack);
    stack.delete(id);
  }
  return n;
}

/** Appends the triangles of one object, transformed by `m`, to `out`. A component recurses with its own transform. */
function emit(obj: XmlElement, m: Matrix, depth: number, stack: Set<string>, out: number[], byId: Map<string, XmlElement>): void {
  const mesh = childNamed(obj, 'mesh');
  if (mesh) {
    const verts = childNamed(mesh, 'vertices');
    const vlist = verts ? childrenNamed(verts, 'vertex') : [];
    const mapped = new Float64Array(vlist.length * 3);
    vlist.forEach((v, i) => {
      const x = num(v.attrs.x, 'a vertex x');
      const y = num(v.attrs.y, 'a vertex y');
      const z = num(v.attrs.z, 'a vertex z');
      mapped[3 * i] = x * m[0]! + y * m[3]! + z * m[6]! + m[9]!;
      mapped[3 * i + 1] = x * m[1]! + y * m[4]! + z * m[7]! + m[10]!;
      mapped[3 * i + 2] = x * m[2]! + y * m[5]! + z * m[8]! + m[11]!;
    });
    // A mirror (negative determinant) turns every triangle inside out, so its winding is reversed to keep outward normals.
    const flip = determinant(m) < 0;
    const tris = childNamed(mesh, 'triangles');
    for (const t of tris ? childrenNamed(tris, 'triangle') : []) {
      const a = intAttr(t.attrs.v1, 'triangle corner');
      const b = intAttr(t.attrs.v2, 'triangle corner');
      const c = intAttr(t.attrs.v3, 'triangle corner');
      if (a >= vlist.length || b >= vlist.length || c >= vlist.length) throw new InputError('A triangle refers to a vertex that is not in its object.');
      const order = flip ? [a, c, b] : [a, b, c];
      for (const i of order) out.push(mapped[3 * i]!, mapped[3 * i + 1]!, mapped[3 * i + 2]!);
    }
    return;
  }
  const comps = childNamed(obj, 'components');
  if (!comps) return;
  if (depth >= MAX_COMPONENT_DEPTH) throw new InputError('An object in the model is nested too deeply.');
  for (const c of childrenNamed(comps, 'component')) {
    const id = String(intAttr(c.attrs.objectid, 'component object number'));
    const target = byId.get(id);
    if (!target) throw new InputError(`A component refers to object ${id}, which is not in the model.`);
    if (stack.has(id)) throw new InputError('An object in the model refers to itself.');
    stack.add(id);
    // The component's own transform is applied to its object first, then the transform already held for the parent.
    emit(target, mulAffine(parseTransform(c.attrs.transform), m), depth + 1, stack, out, byId);
    stack.delete(id);
  }
}
