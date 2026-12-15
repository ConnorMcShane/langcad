// P0-01 failure-mode probe: fillet radius larger than the 10 mm box height (must fail).
import oc0 from './vendor/opencascade.wasm.mjs';
import { readFileSync } from 'node:fs';
const oc = await oc0({ wasmBinary: readFileSync(new URL('./node_modules/opencascade.js/dist/opencascade.wasm.wasm', import.meta.url)) });
const box = new oc.BRepPrimAPI_MakeBox_1(20, 20, 10).Shape();
const edges = []; const ex = new oc.TopExp_Explorer_2(box, oc.TopAbs_ShapeEnum.TopAbs_EDGE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
while (ex.More()) { const e = oc.TopoDS.Edge_1(ex.Current()); if (!edges.some((x) => x.IsSame(e))) edges.push(e); ex.Next(); }
const vert = edges.filter((e) => { const b = new oc.Bnd_Box_1(); oc.BRepBndLib.Add(e, b, false); const d = b.GetZmax() - b.GetZmin(); b.delete(); return Math.abs(d - 10) < 1e-6; });
try {
  const f = new oc.BRepFilletAPI_MakeFillet(box, oc.ChFi3d_FilletShape.ChFi3d_Rational);
  for (const e of vert) f.Add_2(11, e);
  const ok = f.Build();
  console.log('Build returned', ok, 'IsDone=', f.IsDone(), 'HasResult=', f.HasResult ? f.HasResult() : 'n/a');
  const s = f.Shape();
  console.log('Shape returned, IsNull=', s.IsNull ? s.IsNull() : 'n/a');
} catch (e) {
  console.log('threw', e?.constructor?.name, String(e?.message ?? e).slice(0, 160));
}
const p = new oc.GProp_GProps_1(); oc.BRepGProp.VolumeProperties_1(new oc.BRepPrimAPI_MakeBox_1(1, 2, 3).Shape(), p, false, false, false); console.log('still usable, box volume', p.Mass());
