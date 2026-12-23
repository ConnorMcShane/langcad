// Writes p7-05-joined-l.sketch-studio-3d.json: an L part made by joining two blocks (P7-05). Block A is 40 x 10 mm and block
// B is 10 x 20 mm, touching along y = 10 for x in 0..10; both are 10 mm high. The join leaves their top faces coplanar, the
// case the shell had to fix. Run from the repository root: npx tsx apps/web/e2e/fixtures/make-joined-l.ts
import { writeFileSync } from 'node:fs';
import { addFeature, emptyDocument, serializeProject, type ExtrudeFeature, type SketchFeature } from '../../../../packages/document/src/index';

function rectangle(id: string, x0: number, y0: number, x1: number, y1: number): SketchFeature {
  const pts: [number, number][] = [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
  const entities: SketchFeature['entities'][number][] = pts.map(([x, y], i) => ({ id: `${id}p${i + 1}`, kind: 'point', x, y }));
  for (let i = 0; i < 4; i++) {
    entities.push({ id: `${id}e${i + 1}`, kind: 'line', start: `${id}p${i + 1}`, end: `${id}p${((i + 1) % 4) + 1}` });
  }
  return { id, name: `${id} profile`, kind: 'sketch', suppressed: false, plane: { kind: 'origin', plane: 'XY' }, entities, constraints: [] };
}

function extrude(id: string, sketchId: string, operation: 'newBody' | 'join', target?: string): ExtrudeFeature {
  const outer = [1, 2, 3, 4].map((i) => `${sketchId}e${i}`);
  return {
    id,
    name: `Extrude ${id}`,
    kind: 'extrude',
    suppressed: false,
    profiles: [{ sketchId, outer, holes: [] }],
    direction: { kind: 'oneSide', flip: false },
    extent: { kind: 'blind', distance: { expr: '10 mm' } },
    operation,
    ...(target ? { target } : {}),
  };
}

let doc = emptyDocument('doc-joined-l', 'Joined L');
doc = addFeature(doc, rectangle('skA', 0, 0, 40, 10));
doc = addFeature(doc, extrude('extA', 'skA', 'newBody'));
doc = addFeature(doc, rectangle('skB', 0, 10, 10, 30));
doc = addFeature(doc, extrude('extB', 'skB', 'join', 'extA'));

const out = new URL('./p7-05-joined-l.sketch-studio-3d.json', import.meta.url);
writeFileSync(out, serializeProject(doc, '2026-12-17T00:00:00.000Z'));
console.log(`wrote ${out.pathname}`);
