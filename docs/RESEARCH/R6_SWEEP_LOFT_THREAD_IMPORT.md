# R6-00: sweep, loft, helix, threads and STEP/STL/3MF import

Mission R6-00, 2026-12-17. Branch `r6-00-research`. Research only: no product code changed. Experiments are in `poc/r6/` and were run in Node 25.9.0 with the pinned `occt-wasm` 5.27.0.

## Summary for non-specialists

- **Sweep, loft and helix work in the kernel.** Measured volumes match hand calculations exactly for the straight sweep, the bent sweep, the twisted sweep, the ruled loft and the pyramid. For straight, bent and mitred sweeps, every side face can be traced back to the profile edge it came from, which is what our face names need (ADR-012). Round corners leave 3 faces without a label.
- **Three traps must be designed around.** (1) The default `sweep()` call gives an invalid solid at a corner; the right-corner or round-corner mode must be chosen explicitly. (2) `pipe` and `simplePipe` return open shells, with no end caps. (3) Lofts have no way to set tangent conditions at the ends in this library. The "Parallel" orientation mode is wrong for bends.
- **Threads can be real geometry.** An M6x1 thread of 12 mm, cut from a rod or into a hole, is valid, matches its hand volume to 0.00%, and takes about 1.4 s to cut on this heavily loaded machine (load average 13 to 17). It adds 60 to 115 faces and about 3,000 to 5,600 triangles at normal quality. A cosmetic thread (a helix line only) takes under 5 ms. **Recommendation:** make cosmetic threads the default and physical threads an explicit feature, built with the kernel's thread groove and a clearance parameter, run in a worker.
- **STEP is the import to build first.** Names, colours, several solids and units (an inch file reads back in mm) all come back correctly. A 4.8 MB STEP file with 1,250 holes imports in 3.8 s and is valid. Re-importing the same file keeps 100% of its face keys; adding one hole keeps 99.7%.
- **STL and 3MF are meshes, not solids, after import.** Each triangle becomes its own face. A cut against an imported STL silently changes nothing, and a fuse fails. Sewing the faces into a solid works (10 s for 100,000 triangles, then the cut is exact), so mesh-to-solid is possible but slow and needs a worker and a limit.
- **Main risk:** the kernel silently accepts wrong argument types (for example a point object where three numbers are expected returns NaN geometry with no error). Our adapter must check every argument before calling it.

## 1. Versions and setup

| Item | Value | Source |
|---|---|---|
| Node | v25.9.0 | `node -v` |
| npm | 11.12.1 | `npm -v` |
| occt-wasm (pinned, installed in the worktree and in `poc/r6`) | 5.27.0, OCCT commit `a9620f61e167ebaef90a15d61d25ebe00a6a8720` | [occt-wasm SOURCE.txt](../../node_modules/occt-wasm/SOURCE.txt), lockfile line 1649 |
| occt-wasm, newer patch releases (not used) | v5.27.1 dated 14 Dec 2026 (bug fixes: closed rims, B-spline seams, offsets, out-of-memory errors; no sweep, loft, helix, thread or STEP change listed). v5.28.0 dated 15 Dec 2026 (conic curves, B-spline edit API) | [v5.27.1 release](https://github.com/andymai/occt-wasm/releases/tag/v5.27.1), [releases page](https://github.com/andymai/occt-wasm/releases) |
| brepjs (ADR-002 allows it for threads and 3MF) | not installed in this mission. Its `brepjs-mesh2solid` package turns STL, OBJ, PLY and 3MF meshes into solids; not tested | [brepjs packages](https://github.com/andymai/brepjs/tree/main/packages), [brepjs README](https://github.com/andymai/brepjs) |
| Machine during runs | 8 cores, load average 13 to 17 from other agents. **All times below are from a loaded machine and are roughly 1.5 to 3 times what an idle machine would show.** | `uptime` |

Verified: occt-wasm exposes sweep, loft, helix, thread groove, STEP and STL calls, and history variants (`*WithHistory`), in `node_modules/occt-wasm/dist/index.d.ts`. It does **not** expose 3MF, a loft with tangent conditions, or a loft with guide curves.

## 2. Sweep (measured)

Script: `poc/r6/scripts/sweep.mjs`. Each time is the median of three fresh builds. Volume is OCCT's `getVolume`; `meshVolume` is an independent divergence-theorem sum over the tessellation at deflection 0.02 mm, angular 0.1 rad. History coverage counts result faces that carry a label from `sweepWithHistory` (profile edge or cap).

| Case | Call and mode | Time (ms) | Volume (mm³) | Hand value (mm³) | Error | Valid | Mesh volume | Faces | Labelled faces |
|---|---|---|---|---|---|---|---|---|---|
| Straight 10x5 x 50 | `sweepFull`, Fixed | 1.6 | 2500 | 2500 (A·L) | 0 | yes | 2500 | 6 | 6/6 |
| Straight | `sweep` | 1.1 | 2500 | 2500 | 0 | yes | 2500 | 6 | 6/6 |
| Straight | `sweepPipeShell` | 2.7 | 2500 | 2500 | 0 | yes | 2500 | 6 | n/a |
| Straight | `pipe` / `simplePipe` | 5.8 / 2.0 | 1666.7 | 2500 | open shell, 0 solids | **no solid** | n/a | 4 | n/a |
| Bend R40, 90°, 10x5 | Fixed | 1.4 | 3141.59 | 3141.59 (A·Rθ, Pappus) | 0 | yes | 3139.07 | 6 | 6/6 |
| Bend | Frenet | 3.2 | 3141.59 | 3141.59 | 0 | yes | 3139.07 | 6 | 6/6 |
| Bend | FixedUp, up=Z | 1.0 | 3141.59 | 3141.59 | 0 | yes | 3139.07 | 6 | 6/6 |
| Bend | Parallel | 4.9 | 2000 | 3141.59 | -36% | yes, but wrong shape | 2000 | 6 | 6/6 |
| L corner 50+50, centred 10x5 | `sweepFull`, Transformed | 4.8 | 2000 | 5000 (mitre) | -60% | **no** | 833 | 10 | 10/10 |
| L corner | RightCorner (mitre) | 3.2 | 5000 | 5000 | 0 | yes | 5000 | 10 | 10/10 |
| L corner | RoundCorner | 6.1 | 4973.2 | none (measured only) | n/a | yes | 4972.4 | 13 | **10/13** |
| L corner | `sweep()` default | 1.4 | 2000 | 5000 | -60% | **no** | 833 | 10 | n/a |
| Twist 90° over 20, 4x4 | `sweepFull`, Auxiliary (helix guide, pitch 80, r 3) | 4.0 | 319.999 | 320 (volume is unchanged by twist) | -0.0003% | yes | 311.3 | 6 | 6/6 |
| Helix r20, pitch 10, 1.5 turns, 8x2 section | Fixed | 10.1 | 3015.93 | 3025.46 (A·L_helix, first order) | -0.32% | yes | 3013.3 | 6 | 6/6 |
| Helix | Frenet | 13.8 | 3015.93 | 3025.46 | -0.32% | yes | 3011.4 | 6 | 6/6 |
| Helix | FixedUp, up=Z | 7.4 | 3015.93 | 3025.46 | -0.32% | yes | 3011.4 | 6 | 6/6 |

Upright check on the helix (z-extent of the last cap, the section is 8 mm tall): Fixed gives **6.985 mm** (the section tilts), Frenet and FixedUp give **8.000 mm** (the section stays upright).

What the numbers mean:
- **Straight, bend, twist:** exact to the digit. Mesh volumes are 0.1 to 3% low because they are tessellations; OCCT's own volume is the reference.
- **Corners:** the default transition in `sweep()` and `sweepFull` (Transformed) gives an invalid solid (`valid: false`). Use RightCorner for a sharp corner. RoundCorner is valid, but gives 3 faces that the spine-by-profile history does not label (see section 7).
- **Parallel mode** keeps the profile's orientation fixed, so it is wrong for bends. Do not expose it for paths that turn.
- **Helix:** 0.3% below the first-order hand value. The difference is the second-order effect of curvature and is assumed, not derived.

## 3. Loft (measured)

Script: `poc/r6/scripts/loft.mjs`. Hand values are closed forms unless marked.

| Case | Call | Time (ms) | Volume (mm³) | Hand (mm³) | Error | Valid | Faces | Note |
|---|---|---|---|---|---|---|---|---|
| Frustum 40x20 to 20x10, h 30 | `loft`, ruled | 15 | 14000 | 14000 (h/3·(A0+A1+√(A0A1))) | 0 | yes | 6 | |
| Frustum | smooth (`ruled=false`) | 3.5 | 14000 | 14000 | 0 | yes | 6 | two sections give the same answer |
| Three sections 40x20, 60x30, 40x20 at z 0, 20, 40 | ruled | 11.9 | 50666.7 | 50666.7 (two frusta) | 0 | yes | 10 | |
| Three sections | smooth | 4.0 | 57600 | none (a Simpson estimate on a quadratic area law gives 60000; not a bound) | n/a | yes | 6 | mesh volume 57484 |
| Circle r10 to square 20x20, h 30 | ruled | 5.2 | 10742.9 | none | n/a | yes | 7 | mesh 10709.5 |
| Circle to square | smooth | 5.5 | 10742.9 | none | n/a | yes | 7 | identical to ruled with two sections |
| Rectangle 40x20 to apex point at z 30 | `loftWithVertices`, ruled | 4.4 | 8000 | 8000 (A·h/3) | 0 | yes | 8 | the apex is a vertex, not a section |
| Frustum, `isSolid=false` | `loft` | 0.8 | 9000 (meaningless) | n/a | n/a | "valid" | 4 | 0 solids: a shell, not a body |

Findings:
- **Tangent ends are not available.** The `loft` signature takes only the wires, `isSolid` and `ruled`; `loftWithVertices` takes only a start and an end point. Onshape's Start and End profile conditions (Normal to profile, Tangent to profile, Match tangent, Match curvature) and guide curves need the underlying OCCT API, which occt-wasm does not expose (verified in `index.d.ts` and `raw-types.d.ts`). Reaching them would need a new WASM build, or a workaround with extra sections, which has not been tested.
- **Smooth and ruled differ with three or more sections.** 57,600 against 50,667 mm³ here. The dialog must show which one the user chose.
- **Vertex-count mismatch** (circle to square) gives a valid solid here, but Onshape warns that it can twist. Not tested for twist.

## 4. Helix curves (measured)

Script: `poc/r6/scripts/helix.mjs`.

| Case | Pitch | Turns | Radius | Length measured (mm) | Length from formula (mm) | Error | Edges | Time (ms) |
|---|---|---|---|---|---|---|---|---|
| M6x1 thread length | 1 | 12 | 3 | 226.5128 | 226.5128 | 0 | 1 | 1 to 26 (first call includes warm-up) |
| M3x0.5 thread length | 0.5 | 24 | 1.5 | 226.5128 | 226.5128 | 0 | 1 | 1.9 |
| Large helix | 10 | 5 | 50 | 1571.592 | 1571.592 | 0 | 1 | 0.2 |

Handedness (measured by sampling the curve): `makeHelixWireHanded` with the default (right-handed) turns **counter-clockwise** about +Z as it rises. With `leftHanded=true` it turns clockwise. Verified in `poc/r6/scripts/helix.mjs`.

Onshape helix (verified from [Onshape helix help](https://cad.onshape.com/help/Content/helix.htm)): Input type Turns, Pitch or Turns and pitch; end condition Height or End point; Revolutions; Target pitch; Height; Computed revolutions; a rounding Flip arrow; an Opposite direction arrow; Start radius and End radius (axis type); Start angle or Start point; Turn direction Clockwise or Counterclockwise. The help page has no right-hand or left-hand option. Our helix's handedness must therefore be shown as turn direction.

## 5. Threads (measured)

Scripts: `poc/r6/scripts/thread.mjs` (solids and cosmetic), `poc/r6/scripts/thread-history.mjs` (history probe, see the end of this section).

Profile used, from ISO 262 and ISO 68-1 constants (assumed, not a measurement): external root radius `d/2 - 0.61343 P` (d3 = d - 1.22687 P); internal minor radius `(d - 1.08253 P)/2`; flat at the crest of an external thread P/8, at its root P/4; internal flat at the minor P/4, at the major P/8. The void (groove) is a trapezoid in the thread's meridian plane. The flank line is kept when the cover radius moves, so clearance and the non-coincident cover give the same flank shape.

Hand value for the void: area of the trapezoid times 2π times its centroid radius times the number of turns (Pappus for a screw motion, assumed; it matched every case to 0.00% below).

| Case | Void volume OCCT (mm³) | Void hand (mm³) | Body volume OCCT (mm³) | Body hand (mm³) | Error | Valid | Faces | Triangles at normal quality (lin 0.1, ang 0.5) | Mesh bytes | Groove (ms) | Cut, median of 3 (ms) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| M6x1 external, 12 mm, rod r3, exact cover | 71.548 | 71.548 | 267.744 | 267.744 | 0 | yes | 60 | 2930 | 108 k | 12 | 1436 |
| M6x1 internal, 12 mm, bore 2.459 in block r5 | 47.581 | 47.581 | 666.991 | 666.991 | 0 | yes | 61 | 3052 | 113 k | 7 | 1377 |
| M6x1 external, cover 0.1 mm outside the rod | 92.848 (includes 21.3 mm³ outside the rod) | 71.548 | 267.744 | 267.744 | 0 | yes | 60 | 3174 | 117 k | 5 | 1418 |
| M6x1 internal, cover 0.1 mm into the bore | 62.244 | 47.581 | 666.991 | 666.991 | 0 | yes | 61 | 3036 | 112 k | 6 | 1614 |
| M3x0.5 external, 12 mm | 17.887 | 17.887 | 66.936 | 66.936 | 0 | yes | 114 | 5396 | 200 k | 17 | 3251 |
| M3x0.5 internal, 12 mm | 11.895 | 11.895 | 873.606 | 873.606 | 0 | yes | 115 | 5632 | 208 k | 43 | 3564 |
| SUPERSEDED, see the P7-03b correction below: M6x1 external, clearance 0.2 mm diametral | 58.594 | 58.594 | 258.455 | 258.455 | 0 | yes | 60 | 2922 | 108 k | 3 | 1445 |
| SUPERSEDED, see the P7-03b correction below: M6x1 internal, clearance 0.2 mm | 39.692 | 39.692 | 655.965 | 655.965 | 0 | yes | 61 | 3088 | 114 k | 3 | 893 |
| SUPERSEDED, see the P7-03b correction below: M3x0.5 external, clearance 0.15 mm | 13.076 | 13.076 | 63.476 | 63.476 | 0 | yes | 114 | 5324 | 202 k | 11 | 1488 |
| SUPERSEDED, see the P7-03b correction below: M3x0.5 internal, clearance 0.15 mm | 8.898 | 8.898 | 869.439 | 869.439 | 0 | yes | 115 | 5452 | 202 k | 9 | 1592 |

Cosmetic thread (a helix only, no solid; `poc/r6/scripts/thread.mjs`):

| Case | Helix length (mm) | Edges | Time (ms) | Wireframe points | Wireframe time (ms) | Solid faces |
|---|---|---|---|---|---|---|
| M6x1 external, at the major radius, 12 mm | 226.513 | 1 | 3.5 (first call) / <1 later | 624 | 0.6 | 0 |
| M6x1 internal, at the minor radius, 12 mm | 185.772 | 1 | 0.3 | 564 | 0.2 | 0 |
| M3x0.5 external, 12 mm | 226.513 | 1 | 0.6 | 978 | 0.2 | 0 |

Notes:
- **Cover coincident with the rod (exact) and cover moved off the surface both give valid solids of the same volume.** The moved cover avoids coincident faces in the boolean, which is the more robust choice; the time difference is within the noise of this loaded machine.
- **Clearance** here is a diametral allowance on the mating surfaces: the external crest is reduced by half, the internal minor is enlarged by half, and the flank line is kept. The clearance values are **assumed**, not tested on a printer.
- **Correction (P7-03b): the clearance rows above are superseded.** "The flank line is kept" was wrong. It only trimmed the tips: the flanks of a bolt and a nut still touched, so a printed pair would bind, and the first build's bolt did not even get its crest reduced (262.94 mm³ against 258.455). The clearance is a diametral allowance on the whole profile, as ISO 965 gives a bolt and a nut: the profile moves radially by c/2, on that part only. External: the major, pitch and root radii are each smaller by c/2, so the rod is turned down by c/2 along the thread (the groove carries a ring from the moved crest to the rod's surface). Internal: the minor, pitch and major radii are each larger by c/2 (the bore is the minor diameter plus c). The flank slope and the flat widths do not change. Hand values are computed in `packages/kernel/test/thread-clearance.test.ts` from the formula (Pappus, integrated over the radius), not taken from the kernel. The mating proof there: bolt and nut with the same clearance do not intersect, and their nearest faces are c times the flank slope over sqrt(1 + slope²) apart, which is about 0.091 mm at c = 0.2 for this profile's flank slope of 0.5095 (27.0 degrees); zero clearance touches. A 3D-printing clearance has to come from the user's printer and material; we have no measured number for either.
- **Correction (P7-03c): the external profile has its flanks at 30 degrees, not 27.0.** Crest flat P/8 at the major, depth 0.61343 P, so the root flat at the minor is P - P/8 - 2 x 0.61343 P x tan 30 = P/6 (not P/4). The 267.744 mm³ (M6x1, 12 mm, c = 0) figure is withdrawn: the formula value is 272.737 mm³, and at c = 0.2 it is 252.904 mm³ (not 248.103). The 0.091 mm gap and the 27.0-degree slope above are superseded: at 30 degrees the flank-normal gap at c = 0.2 is c sin 30 = 0.100 mm, and the measured nearest faces agree.
- **Face naming (threads):** `threadGroove` documents a fixed face order (cover, lower flank, root, upper flank, repeated per patch of under a turn, then the two ends). A feature can therefore name a thread face by its role and turn index. This is a documented order, checked by face count only.
- **Time:** a physical M6 thread takes about 1.5 s in the cut (median of three), on a machine with load 13 to 17. An idle machine is expected to be faster; not measured. Run it in a worker.

History of the cut: section 7 (`thread-history.mjs`, `thread-history2.mjs`). The rod's faces are labelled; the groove's faces need their hashes passed too, and the per-face labelling of the groove is not finished.

## 6. Import (measured)

Scripts: `poc/r6/scripts/gen-5mb.mjs` (makes the test files in the R6-00 scratch folder, not in the repository), `poc/r6/scripts/import.mjs`, `poc/r6/scripts/stl-sew.mjs`.

Test files, all generated by us (no downloads):

| File | Size (bytes) | Content |
|---|---|---|
| `torus.stl` | 4,995,284 | binary STL, 99,904 triangles, torus R30 r10 |
| `torus.3mf` | 5,337,386 | 3MF zip with XML, 576,600 triangles (same torus, finer), deflate-compressed |
| `plate.step` | 4,987,621 | AP214 STEP, one solid, 1,250 cylindrical holes in a plate, XCAF name and colour |
| `parts-mm.step`, `parts-inch.step` | 23,639 and 25,092 | three named, coloured solids (box, pin, ball), written in mm and in inch |

### 6a. STEP: units, solids, names, colours

| Probe | Result |
|---|---|
| `importXCAFFromSTEP` on the mm file | 3 roots: "Body A" (red, volume 6000), "Pin" (blue, 1570.8), "Ball" (grey, 2144.7); names and colours kept; 1 solid each |
| `importStep` on the mm file | 3 solids in one compound; bbox 0 to 108 mm; volume 9715.46 |
| `importXCAFFromSTEP` on the inch file | identical to the mm file: the inch file is read back in mm (bounding box 0 to 108 mm) |
| `importStep` on the inch file | identical to the mm file (3 solids, volume 9715.46) |
| Time for these small files | 12 to 18 ms |

Measured: units, several solids, names and colours all survive a round trip through the STEP writer and reader. The document's length unit is not readable from the API (`unknown`).

### 6b. STEP, 4.8 MB (plate with 1,250 holes)

| Step | Time (ms) | Result |
|---|---|---|
| Read file | - | 4,987,621 bytes |
| `importXCAFFromSTEP` | 5744 | 1 root, named "Perforated plate" |
| `importStep` | 3784 | 1,256 faces; process RSS rose to about 650 MB (includes the XCAF import in the same process) |
| `isValid` | 1680 | valid |
| `getVolume` | 169 | 316,514.2 mm³ |
| Largest planar face (sketch candidate) | 93 | area 39,564 mm², normal (0, 0, 1) |
| Cut with a 4 mm box | 410 | valid, volume 316,450.3 |
| Fuse with a 4 mm box | 331 | valid, volume 316,514.3 |
| `exportStep` back to text | 1567 | 4,988,286 bytes |

Naming after re-import (face key = surface type, area to 0.001 mm², centre of mass to 0.01 mm):

| Probe | Faces | Share of keys matched |
|---|---|---|
| Same file imported twice | 1,256 | 100% |
| One more hole cut into the imported body | 1,256 to 1,258 | 99.68% |

### 6c. STL, 4.8 MB (99,904 triangles)

| Step | Time (ms) | Result |
|---|---|---|
| `importStl` | 1786 (first run), 4520 (in the sewing run) | returns a **compound with 0 solids and 0 shells**: each triangle is its own planar face (99,904 faces) |
| `isValid` | 7414 | reports valid (a face set, not a closed body) |
| `getVolume` | 1708 | 59,202.0 mm³ (torus hand value 2π²Rr² = 59,217.6, -0.026%) |
| Largest planar face (sketch candidate) | 2337 | a single triangle of 0.158 mm². A sketch on it would be meaningless. |
| Cut with a box through the tube | 8193 | **volume unchanged (59,202.0) and reported valid**: the cut silently did nothing |
| Fuse with the same box | - | **error: "fuse: boolean operation failed"** |
| Face keys, same file imported twice | 4720 (keys) | 100% matched |

Sewing the faces into a solid (`stl-sew.mjs`, `sewAndSolidify`, tolerance 1e-4):

| Mesh | Import (ms) | Sew and solidify (ms) | Solids | Valid | Volume (mm³) | Error against exact torus | Cut with box (ms) | Cut volume change (mm³) |
|---|---|---|---|---|---|---|---|---|
| 10,080 triangles (72x70) | 1019 | 791 | 1 | yes | 59,063.1 | -0.26% (inscribed mesh) | 3883 | -64.0 (expected -64.0) |
| 99,904 triangles (5 MB file) | 4520 | 10,018 | 1 | yes | 59,202.0 | -0.026% | 28,687 | -64.0 (expected -64.0) |

Tolerance 1e-3 gave the same result on the small mesh (`sewAndSolidify`, 486 ms).

### 6d. 3MF, 5.3 MB (576,600 triangles, 288,300 vertices)

3MF is a zip of XML. occt-wasm has no 3MF reader, so the test reader in `import.mjs` unzips the package (its own minimal ZIP reader on Node's `zlib`), reads `3D/3dmodel.model` with regular expressions, writes a binary STL in memory and calls `importStl`. This is for measurement only and is not production-safe.

| Step | Time (ms) | Result |
|---|---|---|
| Unzip (3 entries) | 75 | `[Content_Types].xml`, `_rels/.rels`, `3D/3dmodel.model`; unit attribute `millimeter` |
| Parse XML (regex) | 906 | 288,300 vertices, 576,600 triangles |
| Build binary STL in memory | 652 | 28.8 MB |
| `importStl` | 24,085 | same kind of result as the STL file: a compound of triangle faces |
| Process RSS after import | - | 1,310 MB (the STL file gave 276 MB at the same point) |
| Bounding box | 602 | -40 to 40, -40 to 40, -10 to 10 mm: same as the STL |
| `getVolume` | 15,874 | 59,212.9 mm³ (torus exact 59,217.6, -0.008%: finer mesh than the STL, which gave -0.026%) |
| `isValid` | not finished | killed after about 3 minutes; process RSS rose to 3.1 GB |

Not run to completion: sketch-face search, cut and fuse on the 3MF body. A first full run (with those steps) was stopped by pid after 7 minutes with no output, at 1.1 GB RSS. The STL run already showed the behaviour (cut silently unchanged, fuse failed); the 3MF path uses the same `importStl` but this was not re-measured on 576,600 faces.

Read as: 3MF is a valid source of mesh data, costs about 25 s and 1.3 GB to import here, and needs the same sewing and limits as STL. The zip is 5.3 MB because deflate compresses the XML well: 9 bytes per triangle, against 50 bytes in binary STL.

## 7. Face naming with occt-wasm history (ADR-012)

| Feature | History call | What is measured | Result |
|---|---|---|---|
| Sweep, straight and bend | `sweepWithHistory` | `spineGeneratedIndexed` gives (spine edge, profile edge, face) triples | 4 of 4 lateral faces labelled by profile edge; both caps labelled |
| Sweep, mitre corner | same | labels by (spine edge, profile edge) | 10 of 10 faces labelled |
| Sweep, round corner | same | labels | **10 of 13**: the 3 corner faces (two planar quarter discs and one revolved face) come from the spine vertex and have no spine-by-profile triple. They need a vertex label (or a rule) |
| Loft, ruled three sections | `loftWithHistory` | `edgeGeneratedIndexed` gives (input section, edge, face positions) | 8 lateral faces and 2 caps (10 faces), each lateral face with its section edge. Read by eye from the output; not automated |
| Loft, smooth three sections | same | same | 4 lateral faces (one per edge across all sections) and 2 caps |
| Thread cut, rod input only | `cutWithHistory(rod, groove, rodHashes)` | only input 0 hashes passed | 39 `modified` entries for the rod's 3 faces; **29 of 60 result faces (the groove's) are not labelled** |
| Thread cut, rod and groove hashes | `cutWithHistory(rod, groove, [...rodHashes, ...grooveHashes])` | both inputs tracked | 159 `modified` entries, 34 `deleted`, 0 `generated`. Labelling for every result face was **not finished** (the grouped list needs a full decode; partial decode gives 31 of 60 result faces) |
| Imported STEP, STL, 3MF | none (no history in a file) | fingerprint keys | 100% for identical files, 99.7% after one hole (STEP); STL keys are triangles, so names move with any change |

Other API findings relevant to naming:
- `getCenterOfMass` returned the origin for every face of the corner sweep. `getSurfaceCenterOfMass` is what the key code uses. Not investigated further.
- History positions use the library's own face order, so names must be read from the result each time (ADR-006 already requires this).

## 8. Feature plans

Each feature lists the smallest useful first version, the dialog fields in Onshape (as verified on the help pages; where a field is not in Onshape it is marked), the kernel call, the additive change to the stored format (described only, not made), the main risks, and the missions.

### 8.1 Sweep

- **Smallest useful version:** Solid sweep of one closed region along one connected path (sketch or model edges), result operation New or Add. Profile control None or Keep profile orientation. Corners: a sharp corner (mitre) by default.
- **Dialog fields (Onshape, verified on the [sweep help page](https://cad.onshape.com/help/Content/PartStudio/sweep.htm)):** Creation type (Solid, Surface, Thin); Result operation (New, Add, Remove, Intersect); Profile selection (faces or sketch regions); Sweep path; Profile control type (None, Keep profile orientation, Lock profile faces, Lock profile direction); Twist (turns, angle, pitch, opposite direction, extend to full path); Scale factor; Merge scope. The first version needs Profile, Path, Result operation, and Profile control (None or Keep profile orientation). Twist and Scale come later.
- **Kernel call:** `sweepWithHistory(profileWire, spineWire, [], MAX, { mode, transitionMode, up })`, where the profile is the outer wire of one region (ADR-006: holes become separate sweeps). Remove uses `cut`. Mapping (to be decided by the user's own geometry): None to Fixed, Keep profile orientation to FixedUp with up = Z (it kept the 8 mm section upright in the test).
- **Stored format (additive, not made):** new feature type `sweep` with profile reference (provenance name of the sketch or face), path reference (sketch id or edge provenance names), profile control enum, transition enum, operation enum. No existing field changes.
- **Risks:** default transition Transformed gives invalid solids at corners (measured); Parallel mode is wrong for bends; round-corner faces need a vertex label; self-intersecting paths and paths that do not start perpendicular to the profile are not tested; the profile must be placed on the path (Onshape requires Coincident or Pierce).
- **Missions:** R6-01 sweep kernel wrapper and history mapping (kernel package only, tests with Node); R6-02 feature engine and dialog (after the contract mission).

### 8.2 Loft

- **Smallest useful version:** Solid loft through two or more regions in order (start, optional sections, end), result operation New or Add, `ruled` as a clearly named choice (smooth is the default in Onshape's dialog; the ruled checkbox is our addition).
- **Dialog fields (Onshape, verified on the [loft help page](https://cad.onshape.com/help/Content/loft.htm)):** Creation type; Result body operation (New, Add, Remove, Intersect); Profiles (start, cross-sections, end; reorder); Start profile condition and End profile condition (None, Normal to profile, Tangent to profile, Match tangent, Match curvature, Normal direction, Tangent direction, Magnitude); Guides and continuity; Path (Centerline, with Section count); Match connections; Show isocurves; Merge scope; Thin options; Trim ends.
- **Kernel call:** `loftWithHistory(wires, true, ruled, [], MAX, { start, end })`. Vertex ends through the `start`/`end` options.
- **Stored format (additive, not made):** new feature type `loft` with ordered profile references, `ruled` flag, optional start and end vertex references. Later: condition enums and guide references.
- **Risks:** tangent conditions and guides are not in occt-wasm (measured by API inspection); smooth and ruled give different volumes; vertex-count mismatch can twist (Onshape warns; not tested).
- **Missions:** R6-01 loft wrapper (ruled and smooth, vertex ends); the tangent-condition feature is a separate decision for the user (needs a new WASM build or a different method).

### 8.3 Helix

- **Smallest useful version:** A helix curve about an axis from a point: Radius, Pitch, Revolutions (or Height), Turn direction (Clockwise or Counterclockwise). Used as a sweep path or as the cosmetic-thread guide.
- **Dialog fields (Onshape, verified on the [helix help page](https://cad.onshape.com/help/Content/helix.htm)):** Input type (Turns, Pitch, Turns and pitch); End condition (Height, End point); Revolutions; Target pitch; Height; Computed revolutions; Flip rounding arrow; Opposite direction arrow; Start radius and End radius (axis type); Start angle or Start point; Turn direction (Clockwise, Counterclockwise).
- **Kernel call:** `makeHelixWireHanded(origin, axis, pitch, height, radius, leftHanded)`. Turn direction Counterclockwise maps to right-handed (measured: right-handed turns counter-clockwise as it rises).
- **Stored format (additive, not made):** new feature type `helix` with a frame reference (origin, axis) and the parameters above. No changes to existing types.
- **Risks:** the Onshape dialog has no right-hand or left-hand word; we would show "turn direction" and state the thread's handedness in the thread feature. Helix sweeps are accurate to the 0.3% first-order check.
- **Missions:** part of R6-01 (the helix is a wire, not a body).

### 8.4 Threads

- **Smallest useful version:** ISO metric external and internal threads, for M3 and M6 first, on a selected cylindrical face or hole, with length and a diametral clearance parameter. Cosmetic (drawn) as the default; physical (modelled) as an explicit choice.
- **Dialog fields (Onshape, verified on the [External Thread help page](https://cad.onshape.com/help/Content/PartStudio/external_thread.htm)):** Standard (ANSI or ISO); Size (chosen from the cylinder diameter); Threads per inch (ANSI); Pitch (ISO); End type (Blind or Up to Next); Add chamfer (distance, angle); Add undercut (diameter, length); Split face. Onshape's own External Thread is cosmetic only; modelled threads are offered by community FeatureScript features (ThreadLab, Thread Creator) per [Onshape's forum summary](https://forum.onshape.com/discussion/9246/how-to-create-cosmetic-thread), so we would be ahead of the built-in tool. Fields we add: Length, Clearance, Cosmetic or Modelled, Handedness (right only in v1).
- **Kernel call:** `threadGroove(origin, axis, groove)` (for the rod or the bore), then `cut` (or `cutWithHistory`) against the body. Cosmetic: `makeHelixWireHanded` at the thread's diameter.
- **Stored format (additive, not made):** new feature type `thread` with face reference, standard, size, pitch, kind (external or internal), length, end type, clearance, and a cosmetic or physical flag. Physical threads store the groove parameters, not the geometry.
- **Risks:** the physical cut costs about 1.5 s on this machine and adds 60 to 115 faces; clearance values are assumed and must be confirmed on a printer; the thread feature depends on a face reference, so ADR-012 applies (no sliding to another face); the cut's history labels the rod's faces, and the groove's faces need their hashes passed and a full decode (section 7, not finished).
- **Missions:** R6-03 thread kernel (groove, clearance math, tests against the numbers in section 5); R6-04 thread feature in the document engine and the cosmetic display; the clearance default is a user decision.

### 8.5 Import: STEP, then STL and 3MF as meshes

- **Smallest useful version:** Import one STEP file as a read-only body with its names and colours; a tab to see its size and units. STL and 3MF come later, as mesh bodies, with measure and display only, or with sewing if the user accepts the time.
- **Dialog fields:** not verified against an Onshape page in this mission (Onshape's import dialog was not fetched; `unknown`).
- **Kernel call:** `importXCAFFromSTEP` (names, colours, assemblies) and `importStep` (solids). STL: `importStl`, then `sewAndSolidify` in a worker if a solid is needed. 3MF: no occt-wasm call; a parser of our own (the test reader is in `gen-5mb.mjs` and `import.mjs`, regex-based and not production-safe) produces triangles, then the STL path.
- **Stored format (additive, not made):** new feature type `importStep` (or `importMesh`) with the file's bytes or a content hash stored with the project (the bytes are 5 MB or more, so storage is a decision), plus body names and colours. Rebuilding on open needs the bytes.
- **Risks:** STL and 3MF are not solids; booleans silently do nothing on them (measured) or fail; sewing takes about 10 s per 100,000 triangles here and needs a limit; imported faces have no history, so names are fingerprint keys (99.7% stable after one change in STEP, STL keys move with any change); STEP memory is high (about 650 MB RSS during the 4.8 MB import in one process; not separated per call).
- **Missions:** R6-05 STEP import (kernel and engine); R6-06 mesh import with sewing in a worker and a size limit (after the decision in section 9).

## 9. Decisions for the user (not made here)

1. **Stored-format changes** for sweep, loft, helix, thread and import (described in section 8). Each is additive; none is made.
2. **Thread clearance default** (assumed 0.2 mm diametral for M6 and 0.15 mm for M3 in the tests). A printer test is needed.
3. **3MF**: occt-wasm cannot read it. Options: our own parser (done here, regex-based, not production-safe), or brepjs and its `brepjs-mesh2solid` package (a new dependency with its own licence check, not tested here).
4. **Mesh import limits and timing:** sewing 100,000 triangles takes about 10 s and a cut about 29 s on this machine; the user should choose the limit.
5. **occt-wasm upgrade** to 5.27.1 (bug fixes, dated 14 Dec 2026) or 5.28.0 (15 Dec 2026). Not done here: the pin in ADR-002 is exact.
6. **Loft tangent conditions and guides**: not in occt-wasm. A new WASM build or a different method needs a decision.

## 10. Missions that can run side by side

| Mission | Owns | Depends on | Can run with |
|---|---|---|---|
| R6-00a contract | `packages/kernel/src/contract.ts` (new ops `sweep`, `loft`, `helix`, `thread`, `importStep`, `importStl`) | none | runs first, alone, short |
| R6-01 sweep and loft | new `packages/kernel/src/sweep.ts`, `loft.ts`; tests | R6-00a | R6-03, R6-05 |
| R6-02 helix | new `packages/kernel/src/helix.ts`; tests | R6-00a | R6-01, R6-05 |
| R6-03 thread kernel | new `packages/kernel/src/thread.ts` (groove, clearance, cut); tests against section 5 | R6-00a | R6-01, R6-02, R6-05 |
| R6-04 thread feature and cosmetic display | document engine feature file, viewport line | R6-03 | UI missions |
| R6-05 STEP import | new `packages/kernel/src/importStep.ts`, engine feature | R6-00a | R6-01, R6-03 |
| R6-06 mesh import | sewing in a worker; limits | R6-05 and the decision in section 9 | - |
| R6-07 dialogs (sweep, loft, helix, thread, import) | frontend only | the matching engine missions | - |

Register each new operation in its own file, so that `kernel.ts` and the feature registry are not edited by several missions at once (AGENT_WORKFLOW "register through folders").

## 11. Measured and assumed

Measured (this mission, scripts in `poc/r6/`): every number in sections 2 to 7, except the items below.

Assumed or not measured:
- Hand values for threads use ISO 262 and ISO 68-1 constants and a Pappus argument for the void. The void matched OCCT to 0.00% in every case, which supports the argument, but the ISO constants themselves are from memory of the standard and are not checked against a copy of it.
- The helix hand value is a first-order approximation (0.3% difference).
- Mesh volumes are tessellations, and are an independent check only.
- The clearance values are assumed. No printer test.
- Times are from a machine with load average 13 to 17. Relative comparisons are reasonable; absolute values are not.
- The Onshape dialog fields are as published on the help pages fetched on 2026-12-17; Onshape may have changed them.
- Mapping of "Keep profile orientation" to FixedUp is an inference from the upright test, not confirmed against Onshape's behaviour.

## 12. How to run the experiments

Setup (once): `cd poc/r6 && npm install --prefer-offline` (installs the same pinned `occt-wasm` 5.27.0 into `poc/r6/node_modules`, which is ignored by git).

Run one at a time (each prints lines starting with `RESULT`):

| Command | What it measures |
|---|---|
| `node scripts/smoke.mjs` | kernel starts, box volume |
| `node scripts/sweep.mjs` | section 2 |
| `node scripts/loft.mjs` | section 3 |
| `node scripts/helix.mjs` | section 4 |
| `node scripts/thread.mjs` | section 5 (solids and cosmetic), about 10 minutes on the loaded machine |
| `node scripts/thread-history.mjs` | thread cut history (section 7) |
| `node scripts/gen-5mb.mjs` | writes `torus.stl`, `torus.3mf`, `plate.step` into `/private/tmp/claude-501/s/468759476169/scratchpad/r6-00` (about 90 s; set `HOLES=1250` to match the numbers) |
| `node scripts/import.mjs step-small` | section 6a |
| `node scripts/import.mjs step-big` | section 6b (needs the generated files) |
| `node scripts/import.mjs stl` | section 6c (about 1 min) |
| `node scripts/stl-sew.mjs 224 223 1e-4` | sewing, section 6c |
| `node scripts/import.mjs 3mf` | section 6d: parse, import, bounds and volume (about 45 s, about 1.3 GB RSS). `FULL=1` adds the sketch, cut and fuse steps (not completed here; minutes and more than 3 GB) |
| `node scripts/thread-history.mjs`, `node scripts/thread-history2.mjs` | thread cut history, rod only and rod plus groove |
| `node scripts/probe-api-misuse.mjs` | silent argument misuse (section 5 risks) |
| `node scripts/stl-sew.mjs 72 70 1e-4` | sewing on a small torus (fast check) |

Helper modules: `scripts/common.mjs` (kernel init, polyline and rectangle wires, mesh volume), `scripts/gen-5mb.mjs` (torus mesh, binary STL, ZIP and 3MF writer). Probe scripts (`probe-*.mjs`, `dbg` removed) were used to learn the API and are kept for reference.

## 13. Sources

- occt-wasm, pinned: [npm package files](../../node_modules/occt-wasm/), [SOURCE.txt](../../node_modules/occt-wasm/SOURCE.txt), [repository](https://github.com/andymai/occt-wasm)
- occt-wasm v5.27.1 release notes: [release](https://github.com/andymai/occt-wasm/releases/tag/v5.27.1); latest releases: [releases](https://github.com/andymai/occt-wasm/releases)
- brepjs packages (mesh2solid): [packages](https://github.com/andymai/brepjs/tree/main/packages)
- Onshape help: [sweep](https://cad.onshape.com/help/Content/PartStudio/sweep.htm), [loft](https://cad.onshape.com/help/Content/loft.htm), [helix](https://cad.onshape.com/help/Content/helix.htm), [External Thread](https://cad.onshape.com/help/Content/PartStudio/external_thread.htm)
- Onshape forum, modelled threads: [cosmetic thread thread](https://forum.onshape.com/discussion/9246/how-to-create-cosmetic-thread)
- Project: `docs/DECISIONS.md` ADR-002, ADR-006, ADR-007, ADR-012; `docs/PLAN.md` R6 row and "Sweep and loft", "Helix and threads", "STEP and STL import"; `ai_native_parametric_cad_spec.md` sections 6.4, 6.5, 11.1
