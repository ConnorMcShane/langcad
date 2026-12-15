// P0-01 candidate: opencascade.js 1.1.1 raw Emscripten/embind bindings (OCCT V7_4_0p1 per its README).
// Node needs a shim, created by make-shim.mjs (prebench does this): the dist glue is ESM-ish and uses
// require/__dirname. The wasm bytes are passed directly. Run: npm run bench.
import oc0 from './vendor/opencascade.wasm.mjs';
import { readFileSync } from 'node:fs';
import { gzipSync, brotliCompressSync, constants as zc } from 'node:zlib';
import { EXPECTED, relErr, meshVolume, report, HOLE_R, FILLET_R, CHAMFER_D, L, W, H } from '../shared/analytic.mjs';

const wasmBytes = readFileSync(new URL('./node_modules/opencascade.js/dist/opencascade.wasm.wasm', import.meta.url));
const jsBytes = readFileSync(new URL('./vendor/opencascade.wasm.mjs', import.meta.url));

const rows = [];
const check = (name, actual, expected, tol) => {
  const e = relErr(actual, expected);
  rows.push({ check: name, actual, expected, relErr: +e.toExponential(3), pass: e <= tol });
};

const tInit = performance.now();
const oc = await oc0({ wasmBinary: wasmBytes });
const wasmLoadMs = performance.now() - tInit;

// Helpers. Overload suffixes (_1, _2, ...) are positional and only discoverable by trial.
const pnt = (x, y, z) => new oc.gp_Pnt_3(x, y, z);
const dir = (x, y, z) => new oc.gp_Dir_4(x, y, z);
const volume = (s) => { const p = new oc.GProp_GProps_1(); oc.BRepGProp.VolumeProperties_1(s, p, false, false, false); const v = p.Mass(); p.delete(); return v; };
const bbox = (s) => { const b = new oc.Bnd_Box_1(); oc.BRepBndLib.Add(s, b, false); const r = [b.GetXmin(), b.GetYmin(), b.GetZmin(), b.GetXmax(), b.GetYmax(), b.GetZmax()]; b.delete(); return r; };
const uniqueSubshapes = (shape, type) => {
  const out = [];
  const ex = new oc.TopExp_Explorer_2(shape, type, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  while (ex.More()) {
    const cur = ex.Current();
    if (!out.some((o) => o.IsSame(cur))) out.push(cur);
    ex.Next();
  }
  ex.delete();
  return out;
};
const asEdge = (s) => oc.TopoDS.Edge_1(s);
const asFace = (s) => oc.TopoDS.Face_1(s);

async function pipeline() {
  const t = {};
  const tm = (name, fn) => { const s = performance.now(); const v = fn(); t[name] = performance.now() - s; return v; };

  const box = tm('makeBox', () => new oc.BRepPrimAPI_MakeBox_1(L, W, H).Shape());
  const cyl = tm('makeCylinder', () => new oc.BRepPrimAPI_MakeCylinder_3(new oc.gp_Ax2_3(pnt(L / 2, W / 2, -1), dir(0, 0, 1)), HOLE_R, H + 2).Shape());
  const cutter = tm('cut (boolean)', () => { const c = new oc.BRepAlgoAPI_Cut_3(box, cyl); c.Build(); return c; });
  const cut = cutter.Shape();

  // Outer vertical edges by bounding box.
  const outer = uniqueSubshapes(cut, oc.TopAbs_ShapeEnum.TopAbs_EDGE).map(asEdge).filter((e) => {
    const b = bbox(e);
    return Math.abs(b[3] - b[0]) < 1e-6 && Math.abs(b[4] - b[1]) < 1e-6 && Math.abs(b[5] - b[2] - H) < 1e-6 &&
      (b[0] === 0 || b[0] === L) && (b[1] === 0 || b[1] === W);
  });
  if (outer.length !== 4) throw new Error(`expected 4 outer edges, got ${outer.length}`);
  const filleter = tm('fillet 4 edges', () => {
    const f = new oc.BRepFilletAPI_MakeFillet(cut, oc.ChFi3d_FilletShape.ChFi3d_Rational);
    for (const e of outer) f.Add_2(FILLET_R, e); // Add_2 = (radius, edge)
    f.Build();
    return f;
  });
  const filleted = filleter.Shape();

  // Top face of the filleted solid (plane at z = H), used as the chamfer reference face.
  const topFace = uniqueSubshapes(filleted, oc.TopAbs_ShapeEnum.TopAbs_FACE).map(asFace).find((f) => {
    const b = bbox(f);
    return Math.abs(b[2] - H) < 1e-6 && Math.abs(b[5] - H) < 1e-6;
  });
  const rim = uniqueSubshapes(filleted, oc.TopAbs_ShapeEnum.TopAbs_EDGE).map(asEdge).filter((e) => {
    const b = bbox(e);
    return Math.abs(b[2] - H) < 1e-6 && Math.abs(b[5] - H) < 1e-6 && Math.abs((b[3] - b[0]) - 2 * HOLE_R) < 1e-6;
  });
  if (rim.length < 1) throw new Error('no hole rim edges');
  const chamferer = tm('chamfer rim', () => {
    const c = new oc.BRepFilletAPI_MakeChamfer(filleted);
    for (const e of rim) c.Add_3(CHAMFER_D, CHAMFER_D, e, topFace); // Add_3 = (distance1, distance2, edge, reference face)
    c.Build();
    return c;
  });
  const chamfered = chamferer.Shape();

  const mesh = tm('tessellate (0.01)', () => {
    const m = new oc.BRepMesh_IncrementalMesh_2(chamfered, 0.01, false, 0.2, false);
    m.Perform_1();
    return m;
  });
  void mesh;

  const writer = tm('exportSTEP', () => {
    const w = new oc.STEPControl_Writer_1();
    w.Transfer(chamfered, oc.STEPControl_StepModelType.STEPControl_AsIs, true);
    w.Write('/out.step');
    w.delete();
    return oc.FS.readFile('/out.step', { encoding: 'utf8' });
  });
  const back = tm('importSTEP', () => {
    oc.FS.writeFile('/in.step', writer);
    const rd = new oc.STEPControl_Reader_1();
    rd.ReadFile('/in.step');
    rd.TransferRoots();
    const s = rd.OneShape();
    rd.delete();
    return s;
  });
  return { t, cut, filleted, chamfered, back, stepText: writer, tessellated: chamfered };
}

// Mesh readback is done once, after the timed pipeline (see triangles()).
function triangles(shape) {
  // Node positions are in the face's local frame: apply its TopLoc_Location and
  // flip winding for REVERSED faces, otherwise signed volume is wrong.
  const pos = [], idx = [];
  let offset = 0;
  for (const f of uniqueSubshapes(shape, oc.TopAbs_ShapeEnum.TopAbs_FACE).map(asFace)) {
    const loc = new oc.TopLoc_Location_1();
    const handle = oc.BRep_Tool.Triangulation(f, loc); // Handle<Poly_Triangulation>
    const tri = handle.get ? handle.get() : handle;     // unwrap the Handle
    if (!tri || tri.isNull?.()) continue;
    const trsf = loc.Transformation();
    const reversed = f.Orientation_1() === oc.TopAbs_Orientation.TopAbs_REVERSED;
    const n = tri.NbNodes(), k = tri.NbTriangles();
    for (let i = 1; i <= n; i++) {
      const p = tri.Node(i).Transformed(trsf);
      pos.push(p.X(), p.Y(), p.Z());
    }
    for (let i = 1; i <= k; i++) {
      const T = tri.Triangle(i);
      const a = T.Value(1) - 1, b = T.Value(2) - 1, c = T.Value(3) - 1;
      if (reversed) idx.push(a + offset, c + offset, b + offset);
      else idx.push(a + offset, b + offset, c + offset);
    }
    offset += n;
  }
  return { positions: new Float64Array(pos), indices: new Uint32Array(idx) };
}

const pipelines = [];
for (let i = 0; i < 6; i++) pipelines.push(await pipeline());
const last = pipelines[pipelines.length - 1];
const med = (k) => { const xs = pipelines.slice(1).map((o) => o.t[k]).sort((a, b) => a - b); return xs[Math.floor(xs.length / 2)]; };
const timesMs = Object.fromEntries(Object.keys(pipelines[0].t).map((k) => [k, { cold: +pipelines[0].t[k].toFixed(2), median: +med(k).toFixed(2) }]));

check('volume after cut', volume(last.cut), EXPECTED.volumeAfterCut, 1e-6);
check('volume after fillet', volume(last.filleted), EXPECTED.volumeAfterFillet, 1e-6);
check('volume after chamfer', volume(last.chamfered), EXPECTED.volumeAfterChamfer, 1e-6);
const b = bbox(last.chamfered);
check('bbox x', b[3] - b[0], L, 1e-9); check('bbox y', b[4] - b[1], W, 1e-9); check('bbox z', b[5] - b[2], H, 1e-9);
check('STEP re-import volume', volume(last.back), volume(last.chamfered), 1e-6);
const tri = triangles(last.tessellated);
check('mesh volume vs analytic (tessellated)', meshVolume(tri.positions, tri.indices), EXPECTED.volumeAfterChamfer, 5e-3);
rows.unshift({ check: 'wasm load (module init, cold, ms)', actual: +wasmLoadMs.toFixed(1), pass: true });

const sizes = {
  wasmBytes: wasmBytes.length,
  wasmGzip: gzipSync(wasmBytes, { level: 9 }).length,
  wasmBrotli: brotliCompressSync(wasmBytes, { params: { [zc.BROTLI_PARAM_QUALITY]: 11 } }).length,
  jsGlueBytes: jsBytes.length,
};
const ok = report('opencascade.js@1.1.1 (raw bindings)', rows);
console.log(JSON.stringify({ wasmLoadMs: +wasmLoadMs.toFixed(1), timesMs, mesh: { triangles: tri.indices.length / 3 }, sizes, rss: process.memoryUsage().rss }, null, 2));
process.exitCode = ok ? 0 : 1;
