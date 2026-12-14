import { fileURLToPath } from 'node:url';
// Tessellation with face groups, STEP export and re-import, STL and 3MF round trips.
import {
  box,
  cylinder,
  cut,
  mesh,
  exportSTEP,
  importSTEP,
  exportSTL,
  importSTL,
  exportThreeMF,
  importThreeMF,
  measureVolume,
  measureArea,
  getFaces,
} from 'brepjs';
import { record, checkAnalytic, time, must } from './lib.mjs';


const SEC = 'mesh-io';
const PI = Math.PI;

// Triangle-mesh area from positions and indices (independent of brepjs).
function meshArea(m) {
  let area = 0;
  const v = m.vertices;
  const t = m.triangles;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3;
    const b = t[i + 1] * 3;
    const c = t[i + 2] * 3;
    const ux = v[b] - v[a], uy = v[b + 1] - v[a + 1], uz = v[b + 2] - v[a + 2];
    const wx = v[c] - v[a], wy = v[c + 1] - v[a + 1], wz = v[c + 2] - v[a + 2];
    const cx = uy * wz - uz * wy;
    const cy = uz * wx - ux * wz;
    const cz = ux * wy - uy * wx;
    area += 0.5 * Math.sqrt(cx * cx + cy * cy + cz * cz);
  }
  return area;
}

export async function run() {
  // Reference solid: box minus cylinder (volume 7214.6018, area computed by kernel).
  const solid = must(
    cut(box(40, 20, 10), cylinder(5, 30, { at: [20, 10, -5] })),
    'cut'
  );
  const solidVol = must(measureVolume(solid), 'vol');
  const solidFaces = getFaces(solid);
  record(SEC, 'reference solid faces', solidFaces.length === 7, {
    faces: solidFaces.length,
    note: 'box has 6 faces; the bore adds one cylindrical face, so 7 expected',
  });

  // 1. Tessellation with face groups.
  const meshTime = time(() => mesh(solid, { tolerance: 0.01, angularTolerance: 0.1, cache: false }), 5);
  const m = meshTime.value;
  const groups = m.faceGroups;
  const triCount = m.triangles.length / 3;
  const groupTris = groups.reduce((s, g) => s + g.count / 3, 0);
  record(SEC, 'mesh face groups cover all triangles', groupTris === triCount, {
    triangles: triCount,
    groupTriangles: groupTris,
    groups: groups.length,
  });
  record(SEC, 'mesh faceId values are kernel hashes (transient)', true, {
    sampleFaceIds: groups.slice(0, 3).map((g) => g.faceId),
    note: 'faceId = faceHash from the kernel; not persistent',
  });
  // Analytic surface area of the cut solid: box 2800 - bore 2*pi*r*h_inside... bore removes
  // the cylinder hole through top and bottom (2*pi*5^2 each = 157.08) and adds lateral
  // area 2*pi*5*10 = 314.16. Total = 2800 - 2*pi*25 + 2*pi*5*10 = 2800 - 157.08 + 314.16.
  const analyticArea = 2800 - 2 * PI * 25 + 2 * PI * 5 * 10;
  checkAnalytic(SEC, 'mesh triangle area vs analytic surface area', meshArea(m), analyticArea, 0.5);
  checkAnalytic(
    SEC,
    'kernel measureArea vs analytic surface area',
    must(measureArea(solid), 'area'),
    analyticArea,
    0.01
  );
  record(SEC, 'mesh timing (tol 0.01)', true, {
    coldMs: meshTime.coldMs,
    medianMs: meshTime.medianMs,
    triangles: triCount,
  });

  // 2. STEP export and re-import.
  const stepTime = time(() => must(exportSTEP(solid), 'exportSTEP'), 5);
  const stepBlob = stepTime.value;
  record(SEC, 'STEP blob size', stepBlob.size > 0, { bytes: stepBlob.size, type: stepBlob.type });
  const importTime = await timeAsync(() => importSTEP(stepBlob), 3);
  const reimported = must(importTime.value, 'importSTEP');
  checkAnalytic(
    SEC,
    'STEP re-import volume vs original',
    must(measureVolume(reimported), 'vol'),
    solidVol,
    0.001
  );
  record(SEC, 'STEP re-import face count', getFaces(reimported).length === solidFaces.length, {
    faces: getFaces(reimported).length,
  });
  record(SEC, 'STEP export timing', true, { coldMs: stepTime.coldMs, medianMs: stepTime.medianMs });
  record(SEC, 'STEP import timing', true, {
    coldMs: importTime.coldMs,
    medianMs: importTime.medianMs,
  });

  // 3. STL export and re-import (sewn into a solid). Checked as binary and as ASCII.
  const stlBin = must(
    exportSTL(solid, { tolerance: 0.01, angularTolerance: 0.1, binary: true }),
    'exportSTL(binary)'
  );
  const binBytes = new Uint8Array(await stlBin.arrayBuffer());
  const binTris = new DataView(binBytes.buffer).getUint32(80, true);
  record(SEC, 'STL binary size = 84 + 50*triangles', binBytes.length === 84 + 50 * binTris, {
    bytes: binBytes.length,
    triangles: binTris,
  });
  const stlAscii = must(exportSTL(solid, { tolerance: 0.01, angularTolerance: 0.1 }), 'exportSTL');
  const asciiText = await stlAscii.text();
  record(SEC, 'STL default export format', true, {
    startsWith: asciiText.slice(0, 5),
    bytes: asciiText.length,
    facets: (asciiText.match(/facet normal/g) || []).length,
  });
  const stlBlob = stlBin;
  const stlIn = await importSTL(stlBlob);
  if (stlIn.ok) {
    checkAnalytic(
      SEC,
      'STL re-import volume (sewn) vs original',
      must(measureVolume(stlIn.value), 'vol'),
      solidVol,
      1
    );
  } else {
    record(SEC, 'STL re-import volume', false, { error: stlIn.error?.code });
  }

  // 4. 3MF export from the tessellation and re-import.
  const mfTime = time(() => exportThreeMF(m), 3);
  const mfBuf = mfTime.value;
  const sig = new Uint8Array(mfBuf).slice(0, 2);
  record(SEC, '3MF is a zip container (PK signature)', sig[0] === 0x50 && sig[1] === 0x4b, {
    bytes: mfBuf.byteLength,
  });
  const mfIn = await importThreeMF(new Blob([mfBuf], { type: 'model/3mf' }));
  if (mfIn.ok) {
    checkAnalytic(
      SEC,
      '3MF re-import volume vs original',
      must(measureVolume(mfIn.value), 'vol'),
      solidVol,
      1
    );
  } else {
    record(SEC, '3MF re-import volume', false, { error: mfIn.error?.code });
  }
  record(SEC, '3MF export timing', true, { coldMs: mfTime.coldMs, medianMs: mfTime.medianMs });

  return { solid, reimported };
}

async function timeAsync(fn, reps) {
  const samples = [];
  let value;
  for (let i = 0; i < reps; i++) {
    const t0 = performance.now();
    value = await fn();
    samples.push(performance.now() - t0);
  }
  const sorted = [...samples].sort((x, y) => x - y);
  return { value, coldMs: samples[0], medianMs: sorted[Math.floor(sorted.length / 2)] };
}

// self-run when executed directly (node scripts/03-mesh-io.mjs)
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { init } = await import('brepjs');
  await init();
  await run();
}
