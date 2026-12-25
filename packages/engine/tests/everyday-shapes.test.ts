// Everyday shapes, each built on the real kernel. Where a formula gives the volume it is checked; the others must build into one solid.
// The list was written on 2026-12-25 to find what the kernel refused: round lofts, tips, drafts of round walls, ellipses along a path.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { buildProgram } from '../src/index';
import { createHeadlessEngine, type HeadlessEngine } from '../src/headless';

let engine: HeadlessEngine;
beforeAll(() => {
  engine = createHeadlessEngine();
});
afterAll(() => engine.dispose());

const P = Math.PI;
const box = (l=60,w=40,h=20,r=0) => `s = sketch(on: XY) { o = rect(center: (0, 0), size: (${l}, ${w})${r?`, corner_radius: ${r}`:''}) }\nb = extrude(s, distance: ${h} mm)\n`;
const cyl = (r=20,h=30) => `s = sketch(on: XY) { o = circle(center: (0, 0), radius: ${r}) }\nb = extrude(s, distance: ${h} mm)\n`;
const cone = (r=20,q=10,h=30) => `p = plane(XY, offset: ${h} mm)\ns = sketch(on: XY) { o = circle(center: (0, 0), radius: ${r}) }\nt = sketch(on: p) { o = circle(center: (0, 0), radius: ${q}) }\nb = loft(s, t)\n`;
const coneV=(r:number,q:number,h:number)=>P*h/3*(r*r+r*q+q*q);
const pyr = (a=40,c=20,h=30)=>`p = plane(XY, offset: ${h} mm)\ns = sketch(on: XY) { o = rect(center: (0, 0), size: (${a}, ${a})) }\nt = sketch(on: p) { o = rect(center: (0, 0), size: (${c}, ${c})) }\nb = loft(s, t)\n`;
const rev=(pts:string)=>`s = sketch(on: XZ) {\n  o = path(${pts})\n  a = line((0, 0), (0, 50), construction: true)\n}\nb = revolve(s.o, axis: s.a)\n`;
const elbow=(pts:string,prof:string,extra='')=>`w = sketch(on: XZ) { way = path(${pts}, closed: false) }\nc = sketch(on: XY) { ${prof} }\nb = sweep(c, path: w${extra})\n`;
const rr=(l:number,w:number,r:number)=>l*w-(4-P)*r*r;

const SHAPES: [name: string, program: string, volume?: number][] = [
  ['shell 2 opposite faces',box()+'h = shell(b, thickness: 2 mm, open: [b.top, b.bottom])\n',(2400-56*36)*20],
  ['shell top + side',box()+'h = shell(b, thickness: 2 mm, open: [b.top, b.front])\n',48000-56*38*18],
  ['shell cylinder',cyl()+'h = shell(b, thickness: 2 mm, open: b.top)\n',P*400*30-P*324*28],
  ['shell cone',cone()+'h = shell(b, thickness: 2 mm, open: b.end)\n'],
  ['shell pyramid',pyr()+'h = shell(b, thickness: 2 mm, open: b.end)\n'],
  ['shell filleted all, r4 t2',box()+'f = fillet(edges(b), radius: 4 mm)\n'],
  ['shell after post',box()+'k = sketch(on: b.top) { o = circle(center: (0, 0), radius: 5) }\nq = extrude(k, distance: 10 mm, join: b)\nh = shell(b, thickness: 2 mm, open: b.bottom)\n'],
  ['shell with hole through floor',box()+'k = sketch(on: b.bottom) { o = circle(center: (0, 0), radius: 5) }\nq = extrude(k, through: true, cut: b)\nh = shell(b, thickness: 2 mm, open: b.top)\n'],
  ['shell L outline',`s = sketch(on: XY) { o = path((0, 0), (60, 0), (60, 20), (20, 20), (20, 60), (0, 60)) }\nb = extrude(s, distance: 20 mm)\nh = shell(b, thickness: 2 mm, open: b.top)\n`],
  ['shell L rounded r2',`s = sketch(on: XY) { o = path((0, 0), (60, 0), (60, 20), (20, 20), (20, 60), (0, 60)) }\nb = extrude(s, distance: 20 mm)\nf = fillet(edges(b, parallel: Z), radius: 2 mm)\nh = shell(b, thickness: 2 mm, open: b.top)\n`],
  ['shell slot',`s = sketch(on: XY) { o = slot(center: (0, 0), size: (60, 20)) }\nb = extrude(s, distance: 20 mm)\nh = shell(b, thickness: 2 mm, open: b.top)\n`,(rr(60,20,10))*20-rr(56,16,8)*18],
  ['shell polygon',`s = sketch(on: XY) { o = polygon(center: (0, 0), sides: 6, across: 40) }\nb = extrude(s, distance: 20 mm)\nh = shell(b, thickness: 2 mm, open: b.top)\n`,Math.sqrt(3)/2*(1600*20-1296*18)],
  ['shell ellipse',`s = sketch(on: XY) { o = ellipse(center: (0, 0), radii: (30, 15)) }\nb = extrude(s, distance: 20 mm)\nh = shell(b, thickness: 2 mm, open: b.top)\n`],
  ['shell chamfered corners',box()+'f = chamfer(edges(b, parallel: Z), distance: 5 mm)\nh = shell(b, thickness: 2 mm, open: b.top)\n'],
  ['shell dome (revolved)',rev('(0, 0), (20, 0), arc(to: (0, 20), center: (0, 0), turn: ccw)')+'h = shell(b, thickness: 2 mm, open: b.side(o_1))\n',2/3*P*(8000-5832)],
  ['fillet all edges box',box()+'f = fillet(edges(b), radius: 3 mm)\n',54*34*14+2*3*(54*34+54*14+34*14)+P*9*(54+34+14)+4/3*P*27],
  ['fillet full round slab end r=h/2-',box(60,40,6)+'f = fillet(edges(b), radius: 2.99 mm)\n'],
  ['fillet cylinder rims',cyl()+'f = fillet(edges(b, kind: circle), radius: 3 mm)\n'],
  ['fillet cone rims',cone()+'f = fillet(edges(b, kind: circle), radius: 2 mm)\n'],
  ['fillet post foot',box()+'k = sketch(on: b.top) { o = circle(center: (0, 0), radius: 8) }\nq = extrude(k, distance: 10 mm, join: b)\nf = fillet(edges(b, kind: circle, near: (8, 0, 20)), radius: 3 mm)\n'],
  ['fillet top after corners same r',box(60,40,20,5)+'f = fillet(edges(b.top), radius: 5 mm)\n'],
  ['fillet top r > corner r',box(60,40,20,3)+'f = fillet(edges(b.top), radius: 5 mm)\n'],
  ['chamfer top after corners',box(60,40,20,5)+'f = chamfer(edges(b.top), distance: 2 mm)\n'],
  ['chamfer = corner r',box(60,40,20,5)+'f = chamfer(edges(b.top), distance: 5 mm)\n'],
  ['chamfer cylinder',cyl()+'f = chamfer(edges(b.top), distance: 2 mm)\n',P*400*28+coneV(20,18,2)],
  ['pyramid to tip',`p = plane(XZ, offset: 0 mm)\ns = sketch(on: XY) { o = rect(center: (0, 0), size: (40, 40)) }\nt = sketch(on: p) { k = point((0, 30)) }\nb = loft(s, end: t.k)\n`,16000],
  ['cone to tip',`s = sketch(on: XY) { o = circle(center: (0, 0), radius: 20) }\nt = sketch(on: XZ) { k = point((0, 30)) }\nb = loft(s, end: t.k)\n`,P*400*10],
  ['cone by revolve',rev('(0, 0), (20, 0), (0, 30)'),P*400*10],
  ['sphere by revolve',rev('(0, -20), arc(to: (0, 20), center: (0, 0), turn: ccw)'),4/3*P*8000],
  ['torus by revolve',`s = sketch(on: XZ) {\n  o = circle(center: (20, 0), radius: 5)\n  a = line((0, 0), (0, 50), construction: true)\n}\nb = revolve(s.o, axis: s.a)\n`,2*P*20*P*25],
  ['round to square loft',`p = plane(XY, offset: 30 mm)\ns = sketch(on: XY) { o = rect(center: (0, 0), size: (40, 40)) }\nt = sketch(on: p) { o = circle(center: (0, 0), radius: 10) }\nb = loft(s, t)\n`],
  ['round to rounded square loft',`p = plane(XY, offset: 30 mm)\ns = sketch(on: XY) { o = rect(center: (0, 0), size: (40, 40), corner_radius: 5) }\nt = sketch(on: p) { o = circle(center: (0, 0), radius: 10) }\nb = loft(s, t)\n`],
  ['rounded square loft',`p = plane(XY, offset: 30 mm)\ns = sketch(on: XY) { o = rect(center: (0, 0), size: (40, 40), corner_radius: 5) }\nt = sketch(on: p) { o = rect(center: (0, 0), size: (20, 20), corner_radius: 5) }\nb = loft(s, t)\n`],
  ['hex to circle loft',`p = plane(XY, offset: 30 mm)\ns = sketch(on: XY) { o = polygon(center: (0, 0), sides: 6, across: 40) }\nt = sketch(on: p) { o = circle(center: (0, 0), radius: 10) }\nb = loft(s, t)\n`],
  ['slot loft',`p = plane(XY, offset: 30 mm)\ns = sketch(on: XY) { o = slot(center: (0, 0), size: (60, 20)) }\nt = sketch(on: p) { o = slot(center: (0, 0), size: (40, 10)) }\nb = loft(s, t)\n`],
  ['pipe elbow',elbow('(0, 0), (0, 20), arc(to: (20, 40), center: (20, 20), turn: cw), (40, 40)','o = circle(center: (0, 0), radius: 5)'),P*25*(40+10*P)],
  ['hollow pipe elbow',elbow('(0, 0), (0, 20), arc(to: (20, 40), center: (20, 20), turn: cw), (40, 40)','o = circle(center: (0, 0), radius: 5)\n  i = circle(center: (0, 0), radius: 4)'),P*9*(40+10*P)],
  ['square bar sharp corner',elbow('(0, 0), (0, 30), (30, 30)','o = rect(center: (0, 0), size: (6, 6))',', corners: mitre'),36*60],
  ['round bar sharp corner, round',elbow('(0, 0), (0, 30), (30, 30)','o = circle(center: (0, 0), radius: 3)')],
  ['round bar sharp corner, mitre',elbow('(0, 0), (0, 30), (30, 30)','o = circle(center: (0, 0), radius: 3)',', corners: mitre'),P*9*60],
  ['ellipse sweep',elbow('(0, 0), (0, 30)','o = ellipse(center: (0, 0), radii: (5, 3))'),P*15*30],
  ['spline sweep',`w = sketch(on: XZ) { way = spline((0, 0), (3, 20), (20, 35), (40, 40)) }\nc = sketch(on: XY) { o = circle(center: (0, 0), radius: 3) }\nb = sweep(c, path: w)\n`],
  ['draft box sides',box()+'d = draft([b.front, b.back, b.left, b.right], angle: 3 deg, neutral: XY)\n'],
  ['draft rounded box sides',box(60,40,20,5)+'d = draft([b.front, b.back, b.left, b.right], angle: 3 deg, neutral: XY)\n'],
  ['ellipse elbow',elbow('(0, 0), (0, 20), arc(to: (20, 40), center: (20, 20), turn: cw), (40, 40)','o = ellipse(center: (0, 0), radii: (5, 3), rotation: 90 deg)'),P*15*(40+10*P)],
  ['ellipse mitre',elbow('(0, 0), (0, 30), (30, 30)','o = ellipse(center: (0, 0), radii: (5, 3))',', corners: mitre'),P*15*60],
  ['ruled tip hex',`s = sketch(on: XY) { o = polygon(center: (0, 0), sides: 6, across: 40) }\nt = sketch(on: XZ) { k = point((0, 30)) }\nb = loft(s, end: t.k, ruled: true)\n`,Math.sqrt(3)/2*1600*10],
  ['draft cylinder',cyl()+'d = draft([b.side(o)], angle: 3 deg, neutral: XY)\n',coneV(20,20-30*Math.tan(3*P/180),30)],
  ['rib in L',`s = sketch(on: XZ) { o = path((0, 0), (50, 0), (50, 5), (5, 5), (5, 40), (0, 40)) }\nb = extrude(s, distance: 30 mm, symmetric: true)\nk = sketch(on: XZ) { l = line((40, 5), (5, 35)) }\nr = rib(k, join: b, thickness: 4 mm, depth: 5 mm)\n`],
  ['countersink edge to edge',box()+'k = sketch(on: b.top) { m = point((0, 0)) }\nh = hole(k, diameter: 4 mm, through: true, countersink: (8 mm, 90 deg))\n',48000-P*4*20-(coneV(4,2,2)-P*4*2)],
  ['thread M8 rod real',`s = sketch(on: XY) { o = circle(center: (0, 0), radius: 4) }\nb = extrude(s, distance: 20 mm)\nt = thread(b.side(o), size: "M8", pitch: 1.25 mm, length: 15 mm, real: true)\n`],
  ['shell one-piece slab full round',box(60,40,6)+'f = fillet(edges(b, parallel: Z), radius: 19 mm)\nh = shell(b, thickness: 1 mm, open: b.top)\n'],
  ['fillet inside pocket floor',box(60,40,20)+'k = sketch(on: b.top) { o = rect(center: (0, 0), size: (40, 20), corner_radius: 4) }\nq = extrude(k, distance: 10 mm, cut: b)\nf = fillet(edges(b, near: (0, 10, 10)), radius: 2 mm)\n'],
  ['fillet inside pocket floor r=corner',box(60,40,20)+'k = sketch(on: b.top) { o = rect(center: (0, 0), size: (40, 20), corner_radius: 4) }\nq = extrude(k, distance: 10 mm, cut: b)\nf = fillet(edges(b, near: (0, 10, 10)), radius: 4 mm)\n'],
  ['mirror body touching',`s = sketch(on: XY) { o = rect(corner: (0, 0), size: (20, 20)) }\nb = extrude(s, distance: 5 mm)\nm = mirror(b, plane: YZ)\n`,4000],
  ['pattern cut tangent holes',box()+'k = sketch(on: b.top) { o = circle(center: (-15, 0), radius: 5) }\nq = extrude(k, through: true, cut: b)\np = linear_pattern(q, along: X, count: 4, spacing: 10 mm)\n',48000-4*P*25*20],
  ['cylinder tangent to wall join',box()+'k = sketch(on: b.top) { o = circle(center: (20, 0), radius: 10) }\nq = extrude(k, distance: 10 mm, join: b)\n',48000+P*1000],
  ['cyl flush half on edge',box()+'k = sketch(on: XY) { o = circle(center: (30, 0), radius: 20) }\nq = extrude(k, distance: 20 mm, join: b)\n',48000+P*200*20],
  ['cross pipes same size',`s = sketch(on: XY) { o = circle(center: (0, 0), radius: 10) }\nb = extrude(s, distance: 60 mm, symmetric: true)\nk = sketch(on: XZ) { o = circle(center: (0, 0), radius: 10) }\nq = extrude(k, distance: 60 mm, symmetric: true, join: b)\n`,2*P*100*60-16/3*1000],
  ['fillet cross pipes',`s = sketch(on: XY) { o = circle(center: (0, 0), radius: 10) }\nb = extrude(s, distance: 60 mm, symmetric: true)\nk = sketch(on: XZ) { o = circle(center: (0, 0), radius: 6) }\nq = extrude(k, distance: 60 mm, symmetric: true, join: b)\nf = fillet(edges(b, near: (6, -8, 0)), radius: 1 mm)\n`],
];

it.each(SHAPES)('%s', async (_name, program, volume) => {
  const b = await buildProgram(engine, `model("A")\n${program}`);
  expect(b.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(b.report.bodies).toHaveLength(1);
  expect(b.report.bodies[0]!.solids).toBe(1);
  if (volume !== undefined) expect(Math.abs(b.report.bodies[0]!.volume! / volume - 1)).toBeLessThan(2e-4);
});
