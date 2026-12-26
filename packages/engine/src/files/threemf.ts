// The 3MF file (P2-05): one zip with the 3D model as XML. Each part is one object with its own name, in millimetres, as
// the 3MF core specification asks. The parts are read from the binary STL the kernel writes for each body, welded into an
// indexed mesh (shared corners are one vertex, so a closed body has every edge used twice), and written as XML. The
// package holds [Content_Types].xml, _rels/.rels and 3D/3dmodel.model. Plain TypeScript: it runs in the export worker.

import { zipEntries } from './zip';

export const THREEMF_NAMESPACE = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
export const THREEMF_RELATIONSHIP = 'http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel';
export const THREEMF_MODEL_TYPE = 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml';
export const THREEMF_MODEL_PATH = '3D/3dmodel.model';

/** A welded triangle mesh: positions flat as x, y, z per vertex; indices three per triangle. */
export interface IndexedMesh {
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
}

/** One part of the file: its name as the user sees it, and its mesh in millimetres. */
export interface ThreeMfPart {
  readonly name: string;
  readonly mesh: IndexedMesh;
  /** Where it goes from where its mesh is (mm). */
  readonly shift?: readonly [number, number, number];
  /** Its colour, as '#rrggbb'. */
  readonly color?: string;
}

export interface ThreeMfInput {
  readonly parts: readonly ThreeMfPart[];
  /** The application's name, written as the Application metadata. */
  readonly application: string;
  /** The project's name, written as the Title metadata. */
  readonly title: string;
}

/**
 * Reads a binary STL (84-byte header, then 50 bytes a triangle) and welds its corners: two corners with the same
 * coordinates are one vertex. The triangles keep the order and the winding the STL gives them.
 */
export function weldBinaryStl(bytes: Uint8Array): IndexedMesh {
  if (bytes.byteLength < 84) throw new Error('the STL is shorter than its 84-byte header');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(80, true);
  if (bytes.byteLength !== 84 + 50 * count) throw new Error('the STL length does not match its triangle count');
  const index = new Map<string, number>();
  const positions: number[] = [];
  const indices = new Uint32Array(count * 3);
  for (let t = 0; t < count; t++) {
    for (let v = 0; v < 3; v++) {
      const o = 84 + t * 50 + 12 + v * 12;
      const x = view.getFloat32(o, true);
      const y = view.getFloat32(o + 4, true);
      const z = view.getFloat32(o + 8, true);
      const key = `${x},${y},${z}`;
      let id = index.get(key);
      if (id === undefined) {
        id = positions.length / 3;
        index.set(key, id);
        positions.push(x, y, z);
      }
      indices[t * 3 + v] = id;
    }
  }
  return { positions: new Float32Array(positions), indices };
}

/** Text that is valid in XML 1.0: control characters and unpaired surrogates become U+FFFD, the rest is kept. */
export function xmlSafe(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '�')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '�');
}

/** Escapes text for an XML attribute or element. */
export function xmlEscape(text: string): string {
  return xmlSafe(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** The model XML: unit millimetre, metadata, one object per part, and one build item per object, moved only by its shift. */
export function modelXml(input: ThreeMfInput): string {
  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push(`<model unit="millimeter" xml:lang="en-US" xmlns="${THREEMF_NAMESPACE}">`);
  lines.push(`  <metadata name="Application">${xmlEscape(input.application)}</metadata>`);
  lines.push(`  <metadata name="Title">${xmlEscape(input.title)}</metadata>`);
  lines.push('  <resources>');
  // The colours are one group of base materials. Its number comes after those of the objects, so these stay 1, 2, 3.
  const colours = [...new Set(input.parts.flatMap((p) => (p.color ? [p.color] : [])))];
  const group = input.parts.length + 1;
  if (colours.length > 0) {
    lines.push(`    <basematerials id="${group}">`);
    for (const c of colours) lines.push(`      <base name="${c.toUpperCase()}" displaycolor="${c.toUpperCase()}"/>`);
    lines.push('    </basematerials>');
  }
  input.parts.forEach((part, i) => {
    const id = i + 1;
    const { positions, indices } = part.mesh;
    lines.push(`    <object id="${id}" name="${xmlEscape(part.name)}" type="model"${part.color ? ` pid="${group}" pindex="${colours.indexOf(part.color)}"` : ''}>`);
    lines.push('      <mesh>');
    lines.push('        <vertices>');
    for (let v = 0; v < positions.length; v += 3) {
      lines.push(`          <vertex x="${positions[v]}" y="${positions[v + 1]}" z="${positions[v + 2]}"/>`);
    }
    lines.push('        </vertices>');
    lines.push('        <triangles>');
    for (let t = 0; t < indices.length; t += 3) {
      lines.push(`          <triangle v1="${indices[t]}" v2="${indices[t + 1]}" v3="${indices[t + 2]}"/>`);
    }
    lines.push('        </triangles>');
    lines.push('      </mesh>');
    lines.push('    </object>');
  });
  lines.push('  </resources>');
  lines.push('  <build>');
  input.parts.forEach((p, i) => lines.push(`    <item objectid="${i + 1}"${p.shift ? ` transform="1 0 0 0 1 0 0 0 1 ${p.shift.map((x) => Number(x.toFixed(4))).join(' ')}"` : ''}/>`));
  lines.push('  </build>');
  lines.push('</model>');
  return lines.join('\n') + '\n';
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="${THREEMF_MODEL_TYPE}"/>
</Types>
`;

const RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/${THREEMF_MODEL_PATH}" Id="rel0" Type="${THREEMF_RELATIONSHIP}"/>
</Relationships>
`;

/** The 3MF file as bytes: the zip of the package parts. */
export async function buildThreeMf(input: ThreeMfInput): Promise<Uint8Array> {
  if (input.parts.length === 0) throw new Error('there are no parts to write');
  const encoder = new TextEncoder();
  return zipEntries([
    { name: '[Content_Types].xml', data: encoder.encode(CONTENT_TYPES) },
    { name: '_rels/.rels', data: encoder.encode(RELS) },
    { name: THREEMF_MODEL_PATH, data: encoder.encode(modelXml(input)) },
  ]);
}
