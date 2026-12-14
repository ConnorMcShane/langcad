# Sketch constraint solver comparison (P0-05)

Date of research: 2026-12-14. Spec sections: 4.2 (investigation) and 6.3 (the 18 required constraints, DOF display, redundant versus inconsistent, dragging). Proof of concept: `poc/P0-05/`.

Status: **partial.** planegcs was run in Node and the custom solver was built and run. SolveSpace was assessed from its source, API docs and package metadata only. Its runtime was not measured because installing the `slvs` npm package into the PoC was denied by the permission system (see section 8).

## 1. Recommendation

- **Adopt planegcs** (`@salusoft89/planegcs` 1.3.0, the WASM build of FreeCAD's PlaneGCS, upstream licence LGPL-2.1-or-later) as the leading 2D solver. Run it in a Web Worker behind an app-owned `SketchSolver` interface, so it can be swapped.
- **Main risk:** the licence. The app must stay compatible with an LGPL WASM module, and the package metadata disagree on the version (section 4). Adding it is a copyleft dependency, so the user or orchestrator must approve it (CLAUDE.md, subagent rules). Second risk: drag through temporary constraints costs about 55 ms per frame on a 201-entity chain. Drag with driving pins instead (about 7 ms per frame, measured).
- **Custom TypeScript LM solver:** keep as a fallback only. It agreed with planegcs on DOF, redundant constraints and conflict sets in every case where both report them. But it is about 20 times slower on a 100-line chain, has no trust region, and implements 12 constraint kinds (two of them partial) against the spec's 18. The damping pitfall it hit is recorded in section 5.
- **SolveSpace:** do not adopt unless the user accepts GPL-3.0 for the whole distributed app. Its diagnostics model is the strongest on paper, but it was not measured here.
- **Watch:** `ansatz-wasm` (MIT, not yet able to solve 2D sketches) and `neoscad/sketch-solver` (Rust, MIT/Apache, created 2026-10-07, unproven).

## 2. Candidate verdicts

| Candidate | Licence (verified) | Runs in this PoC | 18 spec constraints | DOF | Redundant / conflict naming | Verdict |
|---|---|---|---|---|---|---|
| **planegcs** `@salusoft89/planegcs` 1.3.0 (WASM of FreeCAD PlaneGCS) | Upstream LGPL-2.1-or-later; package.json says LGPL-2.0-or-later (mismatch) | Yes, Node and Node worker thread | Native types cover all 18 (table in section 6); concentric and collinear by composition | `gcs.dof()`; agreed with the custom solver on all 7 cases | Yes: `get_gcs_conflicting_constraints()`, `get_gcs_redundant_constraints()`, partially redundant; names returned; tested | **Adopt (leading)** |
| **SolveSpace** libslvs (C API; npm `slvs`) | GPL-3.0, no linking exception found | No: install denied | Named constants present in `include/slvs.h` for every type in section 6 (checked by name; radius and collinear by composition) | `dof` field in `Slvs_SolveResult` | Result code `SLVS_RESULT_REDUNDANT_OKAY` distinguishes redundant from inconsistent. The `failed[]` list is for problem constraints; whether it names redundant ones is unknown | Not adopted: GPL-3 forces the app's licence |
| **Ansatz** `ansatz-wasm` 0.3.0 | MIT | Not run (2D not implemented) | 2D constraints return `unsupported_constraint` (README) | Designed in | Designed in (`redundant_constraints` groups) | Watch only |
| **neoscad/sketch-solver** 0.1.0 (Rust) | Apache-2.0 on GitHub; README says MIT OR Apache-2.0 | Not run | 17 kinds listed in README (no collinear or concentric type) | Claimed (`sol.dof`) | Claimed: Householder QR, `sol.conflicts` | Watch; too new to rely on |
| **Custom TS LM** (this PoC) | Ours (no third-party code) | Yes | 12 kinds implemented, see section 5 | Yes (rank by Gram-Schmidt) | Yes, named (deletion filter and row dependence); matched planegcs | Fallback only |
| OndselSolver (FreeCAD/Ondsel) | LGPL per FreeCAD's licence (search result, unverified) | No | 3D assembly solver, not a 2D sketch solver | n/a | n/a | Excluded from 2D |

## 3. Hands-on results

Environment: macOS (darwin), Node v25.9.0, other agents running in the same checkout (timings are therefore noisy; P0-30 is the proper benchmark). Timings are medians of 5 runs after a warm-up. Residuals are measured with **one shared evaluator** (`poc/P0-05/src/model.ts`, `constraintRows`), applied to the output of each solver. The DOF column is the value each solver reports.

Cases (`poc/P0-05/src/model.ts`). Variables = 2 per point plus 1 per circle radius.

| Case | Vars / rows | Custom: residual, DOF, redundant, conflict | planegcs: status, residual, DOF, redundant, conflict | Stable from 20 perturbed starts (custom / planegcs) |
|---|---|---|---|---|
| Rectangle, fully constrained (8 dims) | 8 / 8 | 1e-14, DOF 0 | 0 (Success), 0, DOF 0 | 20/20 / 20/20 |
| Rectangle, under-constrained (height removed) | 8 / 7 | 1e-14, DOF 1 | 0, 0, DOF 1 | 20/20 / 20/20 |
| Rectangle + duplicate parallel (redundant) | 8 / 9 | 1e-14, DOF 0, **redundant `par`** | 1 (Converged), 0, DOF 0, **redundant `par`** | 20/20 / 20/20 |
| Rectangle + distance 50 with width 40 (conflict) | 8 / 9 | residual 5.0, **minimal conflict {h0, w40, dist50}** | 2 (Failed), 5.0, DOF -1, **conflicting {h0, w40, dist50}** | 0/20 / 0/20 (expected) |
| Line tangent to circle (|P0P1|=25, P0 fixed) | 7 / 7 | 1e-14, DOF 0 | 0, 8e-11, DOF 0 | 20/20 / 20/20 |
| 100-line chain, fully constrained (H/V alternating, length 10) | 202 / 202 | 8e-13, DOF 0 | 0, 0, DOF 0 | 20/20 / 20/20 |
| 100-line chain, lengths only | 202 / 102 | 5e-14, DOF 100 | 0, 3e-14, DOF 100 | 20/20 / 20/20 |

Timings (median solve, ms):

| Case | Custom LM | planegcs |
|---|---|---|
| Rectangle, full / under / redundant / conflict | 0.33 / 0.12 / 0.32 / 0.54 | 0.038 / 0.025 / 0.10 / 0.20 |
| Tangent | 0.19 | 0.032 |
| 100-line chain, full (202 vars, 9 iterations) | 86 | 4.4 (build 0.8) |
| 100-line chain, under (100 DOF) | 24 | 8.6 (build 0.3) |
| 300-line chain, full (602 vars) | 1,175 | 64 |
| 300-line chain, under (300 DOF) | 336 | 191 |

Note: planegcs is about 20 times faster than the custom solver on 100 lines, and about 2 to 18 times faster on 300 lines. My inference is that the dense numeric Jacobian and dense Cholesky explain most of the gap; I did not profile it.

### Drag (dragging, spec 6.3)

| Test | Custom, soft drag (weight 1e-3) | Custom, hard pin (weight 1) | planegcs, temporary constraints | planegcs, driving pins |
|---|---|---|---|---|
| Rectangle, under-constrained: drag P2 to (45, 50). Closest feasible point is (40, 50) (x is fixed by width and verticals) | (40.000015, 50.0000), hard residual 5e-6, 0.95 ms/frame | (43.75, 50), hard residual 1.25. Pin conflicts, so the solver compromises | (40, 50), hard residual 0, 0.014 ms/frame | not run |
| 100-line chain, lengths only: drag p50 by (+30, -20), 20 frames | error 3.6e-8, hard residual 1e-12, 344 ms/frame, 1,122 iterations | error 6e-14, hard residual 7e-14, 26 ms/frame, 103 iterations | error 0, hard residual 5e-14, 58 ms/frame | error 0, **7.1 ms/frame** |

Drag interpretation: planegcs "temporary" constraints are soft and give way to conflicts, which is the FreeCAD model. That is correct behaviour, but per the README they switch the solver to SQP. Measured, that is about 8 times slower than driving pins on the chain. Driving pins over-constrain when the dragged point has fewer than 2 DOF, so the app should use temporary drag for those points and driving pins otherwise.

## 4. Licence and distribution

Not legal advice. These are the obligations as I read the sources, for counsel to confirm.

**planegcs** (`@salusoft89/planegcs`)
- Upstream FreeCAD source `src/Mod/Sketcher/App/planegcs/GCS.h` carries `SPDX-License-Identifier: LGPL-2.1-or-later` ([FreeCAD source](https://github.com/FreeCAD/FreeCAD/blob/main/src/Mod/Sketcher/App/planegcs/GCS.h)).
- The wrapper repository's LICENSE is LGPL-2.1 text ([repo](https://github.com/Salusoft89/planegcs)). GitHub reports LGPL-2.1. The wrapper's own header says "version 2.1 of the License, or (at your option) any later version" (`sketch/gcs_wrapper.ts`).
- **Mismatch to fix:** the npm `package.json` says `LGPL-2.0-or-later`. The shipped LICENSE is 2.1 text. Ask the maintainer to correct this, and note both in our licence audit (P0-14).
- The C++ includes `<Eigen/QR>`, so the WASM likely contains Eigen code (Eigen is MPL-2.0, to verify; not checked in this session).
- Obligations, if we use it unmodified: keep the LGPL text and notices; ship the planegcs WASM and JS as separate, replaceable files (so users can relink or swap the library); if we modify planegcs or the wrapper, release those changes under LGPL with source. LGPL does not require the app itself to be open source.

**SolveSpace** (libslvs and `slvs` npm)
- SolveSpace is GPL-3.0 ([COPYING](https://github.com/solvespace/solvespace/blob/master/COPYING.txt); the GitHub licence field is GPL-3.0). I found no linking exception in COPYING.
- The SolveSpace library page says the library is GPLv3 and that "the GPL generally forbids linking the library with proprietary software" ([solvespace.com](https://solvespace.com/library.pl)).
- The `slvs` npm package is `GNU GPL V3` ([npm](https://www.npmjs.com/package/slvs)).
- Consequence: distributing an app that includes libslvs (including serving the WASM or JS to browsers) requires the whole app to be GPL-3.0-compatible. This closes off closed-source or permissively licensed options. Choosing it is a **user decision**.

**Ansatz** (`ansatz-wasm`): MIT, copyright "LAU 2026" ([package](https://www.npmjs.com/package/ansatz-wasm)). Permissive, but 2D solving is not available yet.

**neoscad/sketch-solver**: Apache-2.0 on GitHub; README says dual MIT OR Apache-2.0 ([repo](https://github.com/neoscad/sketch-solver)). The README says its test corpus is derived from SolveSpace (GPL-3.0-or-later) and FreeCAD (LGPL-2.1-or-later) and is not published in the crate. I did not inspect the corpus.

**Custom solver:** our own code, no third-party licence. Implement from the textbook algorithms only. Do not port FreeCAD or SolveSpace code. The custom solver depends on nothing beyond TypeScript.

**Choice of app licence:** planegcs keeps the choice open (LGPL obligations only). SolveSpace forces GPL-3.0 on a distributed app. The user has not chosen a licence, so the SolveSpace choice is theirs to make.

## 5. Custom TypeScript solver (PoC)

Code: `poc/P0-05/src/lm-solver.ts` (solver and rank analysis), `poc/P0-05/src/model.ts` (sketch model, residuals and cases).

Method:
- Levenberg-Marquardt on the stacked residuals. Dense numeric Jacobian by central differences. Normal equations solved by Cholesky. No trust region (DogLeg is not implemented).
- Rank and DOF: row-wise modified Gram-Schmidt in constraint order (two passes). DOF = variables - rank. A constraint whose rows all depend on earlier ones is **redundant**; some dependent rows give **partially redundant**.
- Conflicts: deletion filter over constraints. Run the solver with each constraint removed; a constraint whose removal leaves the system inconsistent is not needed. The surviving set is a minimal inconsistent set.
- Drag: weighted soft rows `w(v_i - target)` added to the least squares.
- Constraint kinds implemented (12): coincident, horizontal, vertical, parallel, perpendicular, equal length, tangent (line-circle only), point distance, horizontal distance, vertical distance, radius, fixed coordinates. Only parallel, horizontal, vertical, distance and tangent (line-circle) are exercised by the cases; perpendicular is implemented but untested. Missing from the spec's 18: concentric, midpoint, symmetric, collinear, angle, diameter. Equal and tangent are partial.

Pitfall found and fixed: Marquardt damping scaled by the diagonal (`lambda * A_ii`) left the null space of under-constrained sketches almost undamped (their `A_ii` is zero). Steps then blew up and LM stalled on drag. In the chain drag with the first damping, 8 of 20 frames failed to converge (32 of 200 at finer steps). The stalled point still had gradient 0.36, so it was an algorithm failure, not a true local minimum. Changing to additive damping `lambda * (1 + A_ii)` gave 0 failures and 103 iterations in total. The first version reported a 16-unit error on the soft drag; the fixed version reaches 3.6e-8. planegcs has no such problem because it uses DogLeg. Any custom solver needs this kind of scaling care and a trust region.

Weaknesses that a production version must address: normal equations square the condition number (use QR or SVD for the solve); the Jacobian is dense; there is no sparse path; there is no analytic Jacobian. The custom solver is honest about DOF and redundancy, but its conflict analysis reruns the solver many times.

## 6. Spec mapping for the 18 constraints

| Spec constraint | planegcs type (verified in its constraint index) | SolveSpace constant (verified in `include/slvs.h` or `DOC.txt`) | Custom PoC |
|---|---|---|---|
| Coincident | `p2p_coincident` | `SLVS_C_POINTS_COINCIDENT` | yes |
| Horizontal | `horizontal_l`, `horizontal_pp` | `SLVS_C_HORIZONTAL` | yes (lines) |
| Vertical | `vertical_l`, `vertical_pp` | `SLVS_C_VERTICAL` | yes (lines) |
| Parallel | `parallel` | `SLVS_C_PARALLEL` | yes |
| Perpendicular | `perpendicular_ll` | `SLVS_C_PERPENDICULAR` | implemented in model.ts, not exercised by any case |
| Tangent | `tangent_lc`, `tangent_cc`, `tangent_la` and others | `SLVS_C_CIRCLE_LINE_TANGENT`, `SLVS_C_ARC_LINE_TANGENT`, `SLVS_C_CURVE_CURVE_TANGENT` | line-circle only |
| Equal | `equal_length`, `equal_radius_cc` and others | `SLVS_C_EQUAL_LENGTH_LINES`, `SLVS_C_EQUAL_RADIUS` | equal length only |
| Concentric | no dedicated type; compose with `p2p_coincident` on centres (inference) | coincident on centres (inference) | no |
| Midpoint | `midpoint_on_line_pppp` (line midpoint on a line); point at midpoint needs composition (inference) | `SLVS_C_AT_MIDPOINT` | no |
| Symmetric | `p2p_symmetric_ppl` (about line), `p2p_symmetric_ppp` (about point) | `SLVS_C_SYMMETRIC`, `SLVS_C_SYMMETRIC_LINE` | no |
| Collinear | `point_on_line_pl` for each point (composition, verified in PoC) | `SLVS_C_PT_ON_LINE` | no |
| Fixed | `coordinate_x`, `coordinate_y`; `fixed` flag on points | `SLVS_C_WHERE_DRAGGED` | yes |
| Distance | `p2p_distance`, `p2l_distance` | `SLVS_C_PT_PT_DISTANCE`, `SLVS_C_PT_LINE_DISTANCE` | point-point |
| Horizontal distance | `difference` on x | `SLVS_C_PROJ_PT_DISTANCE` | yes |
| Vertical distance | `difference` on y | `SLVS_C_PROJ_PT_DISTANCE` | yes |
| Angle | `l2l_angle_ll` (**radians**, verified) | `SLVS_C_ANGLE` (degrees, per DOC) | no |
| Radius | `circle_radius`, `arc_radius` | `SLVS_C_DIAMETER` with half value (inference) | yes |
| Diameter | `circle_diameter` (verified: 25 gives radius 12.5) | `SLVS_C_DIAMETER` | no |

Verified in the planegcs PoC (`poc/P0-05/scratch/extra-types.ts`, `angle-units.ts`): symmetric about a line gives the exact mirror image; circle_diameter gives the right radius; collinear by composition works; the angle constraint takes radians (30 gave -81 degrees, pi/6 gave 30.000 degrees).

## 7. Other notes

- **Diagnostics model.** planegcs returns the names of conflicting, redundant and partially redundant constraints, and `dof()`. A conflicting system returns `dof() = -1` (observed) and `SolveStatus.Failed`. A redundant but consistent system returns `SolveStatus.Converged` (1). Our UI should map those codes, not the number alone.
- **SolveSpace diagnostics** (from header and DOC): `result` codes `OKAY`, `INCONSISTENT`, `DIDNT_CONVERGE`, `TOO_MANY_UNKNOWNS`, `REDUNDANT_OKAY`; `dof`; `failed[]` (requires `calculateFaileds`, which is slow: about n times a solve). It supports `dragged` parameters and `WHERE_DRAGGED`. Not measured.
- **Ansatz** (`ansatz-wasm` 0.3.0, MIT, 3,296 downloads last month per npm): its README says 3D assembly is implemented and 2D sketch constraints are not ([README](https://www.npmjs.com/package/ansatz-wasm)). Its design includes redundancy groups and a JSON contract. Revisit when 2D lands.

## 8. Permission denial and what was not done

- I tried `npm install --save-dev slvs@3.3.0` in `poc/P0-05` to run SolveSpace. The permission system denied the action. I did not retry by another route. The PoC package.json is unchanged from the planegcs install (checked).
- Consequence: SolveSpace's runtime behaviour, timings and diagnostics are **unmeasured**. The npm `slvs` package's `latest` tag is the 2023 dev build 3.1.0-dev.14 (which includes `slvs.js-3.wasm`). The `stable` tag is 3.3.0, whose 6.8 MB `slvs.js` contains no WebAssembly references (inference from its contents; not executed). Someone should confirm which build is intended. The user can approve a run in a later mission.
- Browser: planegcs was run in a Node worker thread only. Nothing ran in a browser, so the Vite `?url` wiring and browser WASM loading are **unknown**.

## 9. Integration gotchas for planegcs

- `DebugMode.NoDebug` must be set. Without it, every solve prints "Sketcher Redundant solving" lines to stdout (observed 104 lines in one run). Setting `debug_mode = DebugMode.NoDebug` silenced it (verified).
- Angles are radians. Convert from the UI's degrees.
- The wrapper's typings are loose (`push_primitive` takes a union that does not match the constraint types). The PoC needed casts. Wrap it in a typed adapter (as `poc/P0-05/src/planegcs-adapter.ts` does).
- `difference` constraints take `param2 - param1 = difference` (observed). The first mapping we wrote gave a mirrored rectangle with residual 80. Keep a test for this.
- Temporary constraints are soft and use SQP (README). Use them for drag on under-constrained points only.
- B-spline support is incomplete per the README. Not needed for the spec's constraint list, but relevant to splines (spec 6.2).
- `GcsWrapper` has `destroy_gcs_module()`. Free it between sketches to avoid WASM memory growth.

## 10. Maintenance and activity (verified)

| Project | Latest activity | Stars / open issues | Note |
|---|---|---|---|
| planegcs wrapper (Salusoft89) | Release 1.3.0 on 2026-10-05; earlier commits 2026-07-06, 2025-04-25, 2024-08-27 ([repo](https://github.com/Salusoft89/planegcs)) | 116 / 4 | Small, sparse cadence. npm last month: 115,509 downloads ([npm API](https://api.npmjs.org/downloads/point/last-month/@salusoft89/planegcs)) |
| FreeCAD (upstream of planegcs C++) | Commits on 2026-12-14 ([repo](https://github.com/FreeCAD/FreeCAD)) | 36,555 / 4,178 | The solver's C++ lives in FreeCAD; the wrapper is thin |
| SolveSpace | Commit 2026-12-14 ([repo](https://github.com/solvespace/solvespace)) | 4,293 / 281 | Active. Its library is GPL |
| `slvs` npm | dist-tags: `latest` 3.1.0-dev.14 (2023), `stable` 3.3.0, `dev` 3.3.0-dev.188 (2026-12-14) | n/a; last month 1,787 downloads | `latest` is stale |
| Ansatz | Last push 2026-10-13 | 1 star | 2D not implemented |
| neoscad/sketch-solver | Created and last pushed 2026-10-07; v0.1.0 | 0 stars | Too new to rely on |

## 11. Open items and follow-ups

- **Licence decision (user):** whether LGPL-2.1+ (planegcs) is acceptable for the app. Whether GPL-3.0 (SolveSpace) is acceptable for the app. Resolve before P0-14.
- **Metadata fix (maintainer):** `LGPL-2.0-or-later` in npm package.json versus LGPL-2.1 in LICENSE.
- **Drag design:** prototype the hybrid (driving pins for points with at least 2 DOF; temporary constraints otherwise). Measure at 60 fps targets.
- **Browser check:** load planegcs in a real browser Worker with Vite (`?url`) and measure. Not done.
- **SolveSpace run:** approve installing the `slvs` package for a PoC run (GPL-3.0; for evaluation only, not shipping).
- **Custom solver:** if it is kept as fallback, move to a trust region (DogLeg), a sparse Jacobian and a QR solve. Add the 6 missing constraint types.
- **Not tested:** partially redundant constraints in planegcs; SolveSpace's `failed[]` on real conflicts; neoscad's claims.

## 12. Sources

Local:
- `ai_native_parametric_cad_spec.md` sections 4.2, 4.9, 6.3 (this repo).

Verified in this session:
- [@salusoft89/planegcs on npm](https://www.npmjs.com/package/@salusoft89/planegcs) (package.json, LICENSE file, dist contents)
- [Salusoft89/planegcs repo](https://github.com/Salusoft89/planegcs) (README, commit list, LICENSE via GitHub API)
- [FreeCAD planegcs GCS.h (LGPL-2.1-or-later header)](https://github.com/FreeCAD/FreeCAD/blob/main/src/Mod/Sketcher/App/planegcs/GCS.h)
- [FreeCAD planegcs directory listing](https://github.com/FreeCAD/FreeCAD/tree/main/src/Mod/Sketcher/App/planegcs)
- [SolveSpace header include/slvs.h](https://github.com/solvespace/solvespace/blob/master/include/slvs.h)
- [SolveSpace library documentation exposed/DOC.txt](https://github.com/solvespace/solvespace/blob/master/exposed/DOC.txt)
- [SolveSpace COPYING.txt (GPL-3.0)](https://github.com/solvespace/solvespace/blob/master/COPYING.txt)
- [SolveSpace library page](https://solvespace.com/library.pl) (licence statement)
- [slvs on npm](https://www.npmjs.com/package/slvs) (metadata and dist-tags; package contents inspected from downloaded tarballs, not executed)
- [ansatz-wasm on npm](https://www.npmjs.com/package/ansatz-wasm) and [LAU-MARS/Ansatz](https://github.com/LAU-MARS/Ansatz) (README, MIT)
- [neoscad/sketch-solver](https://github.com/neoscad/sketch-solver) (README, licence, activity)
- npm downloads API: [planegcs](https://api.npmjs.org/downloads/point/last-month/@salusoft89/planegcs), [slvs](https://api.npmjs.org/downloads/point/last-month/slvs), [ansatz-wasm](https://api.npmjs.org/downloads/point/last-month/ansatz-wasm)

Claims not verified: Eigen licence (MPL-2.0); OndselSolver licence (search summary only); neoscad corpus contents; the planegcs README claims about Vite and SQP (read, not run in a browser).

## 13. Reproduce

```
cd poc/P0-05
npm install
npm run typecheck
npm test                      # runs all cases, drag tests and scaling; writes results.json
node --experimental-strip-types scratch/extra-types.ts   # symmetric, angle, diameter, collinear checks
node --experimental-strip-types scratch/drag-modes.ts    # temporary vs driving drag timing
```

Files: `poc/P0-05/src/model.ts`, `poc/P0-05/src/lm-solver.ts`, `poc/P0-05/src/planegcs-adapter.ts`, `poc/P0-05/src/run-all.ts`, `poc/P0-05/results.json`. Debugging scripts in `poc/P0-05/scratch/`.
