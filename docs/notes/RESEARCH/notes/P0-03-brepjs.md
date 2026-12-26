# brepjs assessment (P0-03)

**Conclusion:** use brepjs for part of the geometry layer, behind our own adapter in the worker. Keep feature history, parameters and constraint solving ours. The main risk is that it has one maintainer and changes quickly.

Checked 2026-12-14: brepjs 20.32.2 (Apache-2.0) on occt-wasm 5.27.0 (wrapper MIT or Apache-2.0; contains OCCT under LGPL-2.1 with the OCCT exception). Scripts and raw results are in `poc/P0-03/`.

## Answers to the spec's questions

| Question | Finding |
|---|---|
| High-level construction | Yes: primitives, booleans, fillet, chamfer, shell, extrude, revolve, loft, sweep, helix, thread, patterns |
| Feature history | No. A generic replay log, with no suppression, rollback or failed-feature state |
| Constraint solver | Not on the default kernel. Only in brepkit, which is AGPL-3.0 and excluded |
| Editable sketches and dimensions | No |
| Dependency-driven regeneration | No. Replay runs in list order |
| Topology for persistent references | Partial. `ShapeRef` roles survived a height edit and a fillet. Raw mesh face IDs differ between identical builds |
| Browser worker | Works in Chrome 159. Safari and Firefox are untested |
| Incremental adoption | Yes. The raw kernel stays reachable |

## Measured (Node 25.9, median of 5, other agents running)

| Operation | Time | Volume check |
|---|---|---|
| Box minus cylinder | 3 ms | exact |
| Fillet 4 edges | 4 ms | exact |
| Shell | 7 ms | exact |
| Revolve | 0.6 ms | exact |
| Helical sweep | 30 ms | 0.00002% error |
| Thread, 5 turns, 80 sections per turn | 187 ms | 0.10% error |
| STEP export / import | 4 / 7 ms | exact |

STL and 3MF round-trip. Size: about 146 KB brotli for the JavaScript used, plus 4.8 MB for the WASM.

## Rules for our adapter

- **Delete every handle explicitly.** The garbage-collection safety net does not work: 200 of 200 undeleted handles stayed alive. Keep a leak test.
- **Validate inputs ourselves.** `box(-1,2,3)` returns a solid, and `NaN` gives an invalid one without an error.
- Register the kernel by hand in a Vite bundle; `brepjs.init()` fails there.
- `box({at})` is centre-based, and `cylinder({at})` is base-based.
- Never persist mesh face IDs or evolution hashes.
- Pin exact versions. There were 84 releases in three months.

## Fallbacks

occt-wasm directly, or replicad (MIT), which has no threads and no 3MF export.

## Not verified

Ambiguous references, generated faces beyond fillets, brepjs's own worker protocol, Safari and Firefox.
