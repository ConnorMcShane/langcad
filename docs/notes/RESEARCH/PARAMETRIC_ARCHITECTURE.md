# Parametric document architecture and topological naming (P0-08)

Date of research: 2026-12-14. Spec sections: 4.3, 5.3, 5.4, 6.1, 6.3, 6.6, 7 and 12. Owner: mission P0-08. Proof of concept: `poc/P0-08/` (own `package.json`, 58 tests, all passing). The TypeScript in `poc/P0-08/src/` is normative. This document explains it. Where the two disagree, the code wins and this file should be corrected.

Evidence tags: **[V]** verified by me (run, or read in a source file, tarball or registry). **[P]** a project's own claim, not independently checked. **[I]** my inference. **unknown** means I could not find out.

## Key decisions

1. **Document = plain JSON, schema v2, all dimensions are expressions.** Every length or angle is a `{ expr }` string. Evaluated values, kernel tokens and mesh data are never saved. Migrations are an explicit chain. Unknown feature kinds are kept as `UnknownFeature` and reported, never dropped.
2. **Expressions: hand-written parser and dimension-checked evaluator, no library.** Canonical units are mm and rad. A unit suffix is read only after a number. Mixed-dimension arithmetic is an error. mathjs was measured at 673 KB minified (193 KB gzip) for one import, so it is rejected.
3. **Dependency graph is a DAG over parameters and features.** It includes body-chain edges, which connect a feature to the last writer of the body it reads. Dirty marking walks the dependents of changed definition hashes. Reuse is content-addressed by definition, input keys and kernel session.
4. **Cancellation is cooperative, between kernel calls.** A running OCCT call cannot be interrupted, so the only hard cancel is terminating the worker, which loses the cache. A failed feature blocks its dependents, and the last fully valid result stays on screen.
5. **Undo/redo = immer patches, one transaction per user action or AI tool batch.** Each transaction stores forward and inverse patches. `preview()` produces a transaction without committing it, so the AI assistant can propose, show and then commit or discard in one step.
6. **Topological naming = provenance keys carried through OCCT history, plus a geometric fingerprint fallback, with explicit states.** Keys look like `f2/lat:e3` ("side face from sketch entity e3 of extrude f2"). Resolution returns `resolved`, `ambiguous` or `lost`, and never silently picks between tied candidates. Splits and merges have defined rules.
7. **Kernel interface is async and operation-level, with positional history.** It reports `same` for unchanged sub-shapes, because OCCT history omits them. A `capabilities.history` flag lets a binding without history degrade to fingerprint-only resolution. occt-wasm 5.27.0 exposes history; replicad does not (see P0-01).
8. **occt-wasm history decodes for the fillet case.** The documented positional `*Indexed` lists decode correctly against known geometry. The boolean `generatedIndexed` list does not decode yet (unknown). This must be closed in P0-20 or P0-23 before the kernel is chosen.
9. **Persistence = JSON envelope with a checksum, stored in IndexedDB.** Autosave writes the document only, with a revision counter that never goes backwards. Export is the durability guarantee, because Safari may evict origin data.
10. **Main risk:** topological-naming fallback thresholds (0.9 score, 0.05 margin) are untested on real models, and the boolean history is undecoded. Both need P0-27 and P0-28 evidence before Phase 2 relies on them.

## 1. Document schema

Normative code: `poc/P0-08/src/schema.ts`. Every type below is plain data.

```ts
export interface ModelDocument {
  readonly format: 'sketch-studio.document';
  readonly schemaVersion: number;            // CURRENT_SCHEMA_VERSION = 2
  readonly id: Id;
  readonly name: string;
  readonly displayLengthUnit: 'mm' | 'cm' | 'in';   // display only; storage is always mm
  readonly parameters: readonly Parameter[];
  readonly features: readonly Feature[];           // tree order; sketches and reference planes are features
  readonly rollbackFeatureId: Id | null;           // features after this one are rolled back
  readonly bodies: readonly BodyRecord[];          // a body's id is the id of the feature that created it
  readonly configurations: readonly Configuration[];
  readonly activeConfigurationId: Id;
  readonly components: readonly unknown[];         // reserved for spec 5.4; empty in P0-08
}

export interface ScalarInput { readonly expr: string }   // "31.8 mm", "handlebar + 2 * wall", "min(h, d) / 5"

export interface Parameter {
  readonly id: Id; readonly name: string;
  readonly kind: 'length' | 'angle' | 'number' | 'boolean';  // checked against the evaluated dimension
  readonly expr: string;
  readonly min?: number; readonly max?: number;           // canonical units
  readonly comment?: string;
  readonly scope: { kind: 'global' } | { kind: 'feature'; featureId: Id };
}

export interface Configuration {                 // a design variant is a set of overrides, not a copy of the document
  readonly id: Id; readonly name: string;
  readonly parameterOverrides: Readonly<Record<Id, string>>;
  readonly suppressionOverrides: Readonly<Record<Id, boolean>>;
}
```

### 1.1 Sketches and the 18 constraints

```ts
export type PlaneRef =
  | { kind: 'origin'; plane: 'XY' | 'YZ' | 'XZ' }
  | { kind: 'referencePlane'; featureId: Id }
  | { kind: 'face'; face: TopoRef };

export type SketchEntity =                        // points, lines, circles, arcs, splines (6.2 expands this later)
  | { id; kind: 'point'; x: number; y: number; construction?: boolean }
  | { id; kind: 'line'; start: Id; end: Id; construction?: boolean }
  | { id; kind: 'circle'; center: Id; radius: number; construction?: boolean }
  | { id; kind: 'arc'; center: Id; start: Id; end: Id; construction?: boolean }
  | { id; kind: 'spline'; controlPoints: readonly Id[]; construction?: boolean };

// The 18 constraint kinds required by spec 6.3, one-to-one with the list in the spec:
// coincident, horizontal, vertical, parallel, perpendicular, tangent, equal, concentric,
// midpoint, symmetric, collinear, fixed, distance, horizontalDistance, verticalDistance,
// angle, radius, diameter.
export interface SketchConstraint { readonly id: Id; readonly enabled: boolean; readonly constraint: SketchConstraintKind }
```

Dimensional constraints hold a `ScalarInput`, so a parameter can drive a sketch. Solver output (degrees of freedom, conflict sets) is cache-only. The solver itself is the planegcs adapter from `docs/notes/RESEARCH/SKETCH_SOLVER_COMPARISON.md`, and the document layer does not depend on it. The POC evaluates only the rectangle sketch (two distance constraints), not a general solve.

### 1.2 Features (discriminated union)

```ts
export type Feature =
  | SketchFeature          // kind 'sketch'
  | ExtrudeFeature         // kind 'extrude'      operation: newBody | join | cut | intersect; extent: blind | throughAll | toFace
  | RevolveFeature         // kind 'revolve'
  | FilletFeature          // kind 'fillet'       target: body id; edges: TopoRef[]; radius: ScalarInput
  | ChamferFeature         // kind 'chamfer'      target; edges: TopoRef[]; distance: ScalarInput
  | BooleanFeature         // kind 'boolean'      op: union | subtract | intersect; target; tools
  | HoleFeature            // kind 'hole'         face: TopoRef; at: [ScalarInput, ScalarInput]; head: counterbore | countersink; thread?: reserved for 6.5
  | ShellFeature           // kind 'shell'        target; openFaces: TopoRef[]; thickness
  | PatternFeature         // kind 'pattern'      seedFeatureIds; linear | circular | mirror
  | ReferencePlaneFeature  // kind 'referencePlane' offset | angle | midplane
  | UnknownFeature;        // kind 'unknown'      originalKind + raw, kept so newer files are not corrupted

interface FeatureBase { readonly id: Id; readonly name: string; readonly suppressed: boolean; readonly comment?: string }
```

Suppression has two sources: `feature.suppressed` and the active configuration's `suppressionOverrides`. Rollback is a single marker, `rollbackFeatureId`. A feature after the marker is `rolledBack`, which is a state, not an edit.

The POC implements `sketch` (XY plane, four-line rectangle with horizontal and vertical distances only), `extrude` (newBody, blind), `fillet`, `chamfer` and `referencePlane` (no body). The other kinds report `unsupported` with their kind name. That is deliberate, so the schema is complete while the kernel work is not.

### 1.3 Topology references

```ts
export interface TopoRef {
  readonly featureId: Id;                  // the feature that created the sub-shape (for provenance)
  readonly type: 'face' | 'edge' | 'vertex';
  readonly key: string;                    // provenance key, see section 6
  readonly fingerprint: Fingerprint;       // last known geometry; a fallback, not an identity
  readonly cardinality: 'one' | 'many';    // a split face is ambiguous for 'one' and resolves for 'many'
  readonly query?: { kind: 'planarNormal'; normal: [number, number, number]; side: 'max' | 'min' };  // reserved, not used by the POC resolver
}
```

What is persisted: the key, the fingerprint, the cardinality, the creator feature id and the optional query. What is never persisted: kernel tokens, positional indices, triangle indices, and the resolved target of the last regeneration.

### 1.4 Versioning and migrations

- `schemaVersion` is an integer. `migrateDocument()` runs a chain `0 -> 1 -> 2` of pure functions. The POC includes `1 -> 2`, which turns a numeric fillet radius into `{ expr: "2 mm" }`, and a test covers it.
- A file with a higher `schemaVersion` than the build is refused with `FUTURE_SCHEMA`. The app should open it read-only once a UI exists. This avoids silent downgrades.
- Features of an unknown kind are kept verbatim as `UnknownFeature`, reported as `unsupported`, and not evaluated. Dropping them would corrupt the file.
- Every migration must come with a fixture file in `tests/fixtures/` (not yet created in P0-08).

## 2. Expression language

Normative code: `poc/P0-08/src/expr.ts` (tokenizer, precedence-climbing parser, evaluator) and `poc/P0-08/src/units.ts`.

### 2.1 Grammar

```text
expr        := or ( '?' expr ':' expr )?
or          := and ( '||' and )*
and         := equality ( '&&' equality )*            short-circuit
equality    := relational ( ('==' | '!=') relational )*
relational  := additive ( ('<' | '<=' | '>' | '>=') additive )*
additive    := term ( ('+' | '-') term )*
term        := unary ( ('*' | '/' | '%') unary )*
unary       := ('-' | '+' | '!') unary | power
power       := primary ( '^' unary )?                   right-associative; -2^2 = -4
primary     := NUMBER UNIT_SUFFIX? | IDENT | IDENT '(' args ')' | '(' expr ')' | 'true' | 'false'
UNIT_SUFFIX := UNIT ( '^' INTEGER )?                      only directly after a NUMBER
UNIT        := 'mm' | 'cm' | 'm' | 'in' | 'deg' | 'rad'
```

There is no implicit multiplication (`2 (a)` is an error), no strings, no user-defined functions, and no property access. `constructor.constructor` is a parse error, and a test checks it.

### 2.2 Units and dimensions

- A value is `{ value, dim }` where `dim = { length, angle }` holds integer exponents. Dimensionless is `{0, 0}`. Canonical storage is mm and radians.
- `+`, `-`, comparisons, `%` and the branches of `?:` need equal dimensions. Otherwise the error is `UNIT_MISMATCH`.
- `*` and `/` add and subtract exponents. `^` needs a dimensionless exponent, and a fractional power needs a dimensionless base.
- `sqrt` halves even exponents. `sin`, `cos`, `tan` need an angle, so `sin(1)` is an error and `sin(30 deg)` is 0.5. `asin`, `acos`, `atan` and `atan2` return an angle.
- A unit symbol is read only directly after a numeric literal. A parameter named `m` therefore still works in `m * 2`. The rule is tested.

### 2.3 Functions

`min`, `max` (same dimension, one or more arguments), `abs`, `floor`, `ceil`, `round`, `clamp(x, lo, hi)`, `sqrt`, `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2`, `exp`, `ln`, `log`. Constants: `pi`, `e`. Reserved names that cannot be parameters: `pi`, `e`, `true`, `false`.

### 2.4 Errors

```ts
type ExprErrorCode = 'PARSE' | 'UNKNOWN_IDENTIFIER' | 'UNKNOWN_FUNCTION' | 'ARITY' | 'UNIT_MISMATCH' | 'TYPE' | 'DIVISION_BY_ZERO' | 'NON_FINITE';
class ExpressionError extends Error { code: ExprErrorCode; span: { start: number; end: number } }
```

Each error has a code and a character span, so the UI can underline the exact token. Parameter-level checks (kind, min and max, reserved names, duplicate names, missing names) are reported by the graph and the regenerator, not by the parser.

### 2.5 Library choice

| Option | Licence (registry, [V]) | Latest version and last modified (registry, [V]) | Verdict |
|---|---|---|---|
| Hand-written (this POC) | ours | n/a | **Chosen.** About 510 lines including the evaluator. Full control of spans, dimensions and the closed function set. |
| mathjs | Apache-2.0 | 15.3.0, modified 2026-11-23 | Rejected. It has units, but a single `evaluate` import bundled to 673,207 bytes minified (192,848 bytes gzip) with esbuild 0.25.12 ([measured](https://github.com/josdejong/mathjs), scratch build). Its general evaluator is wider than we need. |
| expr-eval | MIT | 2.0.2, last modified 2022-06-17 | Rejected. No units, and no release since 2022. |
| peggy | MIT | 5.1.1, modified 2026-10-20 | Fallback. Good grammar generator with build-time errors. Adds a build step. Switch if the grammar grows. |
| chevrotain | Apache-2.0 | 13.3.0, modified 2026-12-09 | Rejected. A parser toolkit, more than the grammar needs. |
| ohm-js | MIT | 17.5.0, modified 2026-03-24 | Rejected for the same reason as peggy, with no advantage here. |

The licence and version data are from `npm view` run on 2026-12-14. The bundle size is my measurement, not a claim by the mathjs project.

**Risk:** the grammar will grow (for example, parameter tables and units such as `ft`). Keep the AST public (`Node` in `expr.ts`) so that a generated parser can replace the hand-written one without changing the evaluator.

## 3. Dependency graph and regeneration

Normative code: `poc/P0-08/src/graph.ts` and `poc/P0-08/src/regen.ts`.

### 3.1 Nodes and edges

- Nodes: `p:<paramId>` for parameters and `f:<featureId>` for features.
- parameter -> parameter, from the names its expression reads.
- feature -> parameter, from every `ScalarInput` of the feature. The scan is generic over the object, so new feature fields are found without changing the graph code.
- feature -> feature, from `featureId`, `sketchId` and `seedFeatureIds` references.
- **Body chain:** a feature that reads or writes body `B` depends on the last feature before it that wrote `B`. This is the edge that keeps unrelated bodies independent. Test `an independent body is not a dependency of another body` checks it.
- Cycles are found with Tarjan's SCC algorithm. The cycle path is reported, and every feature on the cycle is marked `cycle`. Features that read a cycle are `blocked`. Verified by tests on both a parameter cycle and a feature-reference cycle.

### 3.2 Dirty marking and cache keys

1. Each node has a **definition hash**. For a parameter it is `expr | evaluated value | kind`. For a feature it is the canonical JSON of the feature, with `name` and `comment` removed, plus the suppressed flag and the values of the parameters it reads. A rename therefore recomputes nothing (test).
2. Nodes whose hash differs from the last committed run are **changed**. The dirty set is the changed nodes plus everything downstream of them.
3. A clean node reuses its committed result. A dirty node gets a **cache key** `fnv1a(definitionHash | input cache keys | kernel session id)`. A hit reuses the result. A miss calls the kernel.
4. Undo therefore costs no kernel work when the earlier state is still cached. Test `undo of an edit returns to cached results` checks this, and so does `switching back to the default configuration`.
5. The POC uses FNV-1a 32-bit for brevity. The app should use SHA-256 over the canonical string, or keep the full string as the key. At 32 bits a collision is unlikely in one session but not impossible.

### 3.3 Order, configurations and rollback

- Order is a Kahn topological sort with document position as the tie-break, so an unchanged document always gives the same order (test).
- Configurations are applied by `applyConfiguration()` before anything else. Parameter overrides replace expressions, and suppression overrides replace the flag. The result is an ordinary document, so the same code path serves all configurations.
- Rollback marks features after the marker `rolledBack` and never evaluates them. Features before the marker are evaluated as usual (design; not tested).
- Reordering is a graph check: a move is allowed only if the graph stays acyclic. The POC does not implement a reorder command. Its ordering already respects the dependency edges, so the check is a matter of rebuilding the graph.

### 3.4 Failure semantics

- A kernel error (`FAILED_OPERATION`) makes that feature `error`. Its dependents become `blocked`, and each blocked feature lists the node that blocked it.
- A reference that is `lost` or `ambiguous` makes the feature `referenceIssue`, with the candidate list. The user has to repair it.
- **Last valid result:** the regenerator keeps `viewport`, the most recent fully valid run. A failing run returns `current` (with errors) and `viewport` (still showing the previous valid bodies). Test `a failing fillet keeps the last valid viewport` checks this, and also that the unaffected body B is still published.
- Errors are cached as well. Retrying an unchanged failure does not call the kernel again.

### 3.5 Cancellation across the worker boundary

- The orchestrator (graph, parameters, hashing, dirty marking) is pure TypeScript. It calls the kernel through the async `GeometryKernel` interface.
- Each run has a `generation` number. `isCurrent()` is checked **before every kernel call**. When it returns false the run stops with `status: 'superseded'`, and it **commits nothing**, so the next run sees the same dirty set again. Test `a superseded run stops at the next kernel call` checks this with a counted kernel call.
- A kernel call that is already running cannot be interrupted, because OCCT runs synchronously inside WASM. Only `OcctWorker.terminate()` stops it (verified in `occt-wasm` `dist/worker.d.ts`). Terminating the worker also invalidates the session, so every cache entry misses. Use it only for an operation that is clearly too long, and measure first (P0-30).
- Results cross the worker boundary as plain data: `KernelResult` carries fingerprints and history, and tokens are strings valid only in the issuing session.

### 3.6 Measured behaviour (POC, Node 25.9.0, fake kernel with zero latency)

| Scenario | Result |
|---|---|
| First run, 2 bodies (6 features) | 6 features evaluated, 4 kernel calls (extrude, fillet, extrude, chamfer) |
| Same document again | dirty 0, reused 6, kernel calls 0 |
| Change `chamfer` | kernel calls: `chamfer` only |
| Change `depth2` | kernel calls: `extrudeRect`, `chamfer` (body A untouched) |
| Change `depth` | kernel calls: `extrudeRect`, `fillet` (body B untouched) |
| Orchestration only, no-change run | 0.6 ms for 20 features, 4.3 ms for 200 features (median of 7, `poc/P0-08/probe/orchestrator-cost.mts`) |
| One-parameter change, 200 features | dirty 2, one kernel call, 4.1 ms |

The last row is the question for the main thread. Up to a few hundred features, orchestration fits in a frame. The growth from 0.6 to 4.3 ms over a 10x increase in features is faster than linear. The likely cause is the sort-on-every-pop in `topologicalOrder` (`graph.ts`). A binary heap should fix it, and I have not made that change. Above about 1,000 features, move the orchestrator into a worker, or measure again first.

Kernel timings are not part of this table. For scale, P0-03 measured occt-wasm 5.27.0 with a fillet of four vertical edges at a median of 4.7 ms in Node ([P0-03 results](../../poc/P0-03/results.json), `medianMs` of the fillet row). That is one box, not a model.

## 4. Undo and redo

Normative code: `poc/P0-08/src/history.ts`.

### 4.1 Comparison

| Approach | Strength | Weakness | Verdict |
|---|---|---|---|
| Command objects with explicit inverses | Explicit semantics, readable undo names | Every command needs a correct inverse. Many feature kinds means many inverses. An AI batch is a composed command, which is error-prone. | Rejected |
| Full snapshots per step | Trivially correct | Cost grows with history length unless the store is persistent (structural sharing). Gives no diff for the AI to show. | Fallback for version snapshots, which are persisted anyway |
| **Patches per transaction (immer `produceWithPatches`)** | Inverse patches come for free. Patches are small and are a diff the UI can show. Same path for user and AI. | Array patches are index-based, so the patch log is tied to one ordering. Must not store derived values, which the design already forbids. | **Chosen** |

### 4.2 Rules

- Every edit, from the UI or from the AI assistant, is a `transact(label, origin, recipe)`. `origin` is `'user'` or `'ai'`.
- An AI tool-call batch is **one** transaction, so one undo reverts every edit in it. Test `an AI batch of several edits is one undo step`.
- `preview(label, origin, recipe)` returns the next document and the transaction without changing history. The regenerator can run on the preview, which fills the cache. `commit(preview)` then costs no kernel work. Test `preview computes a result without changing the document`.
- A no-op recipe is not recorded.
- The undo stack is memory-only in v1. The patch list is the natural cloud-sync log later (section 7.4).

## 5. Topological naming

### 5.1 What the reference projects do [V unless noted]

**FreeCAD (ElementMap, 1.0).** The header `src/App/ElementMap.h` on `main` defines `ElementMap` with two maps. `indexedNames` maps an `IndexedName` (for example `Face3`, a type and index) to a child element. `mappedNames` maps a persistent `MappedName` string to an `IndexedName`. An element can have several mapped names, but a name maps to one element. Names are encoded with the tag of the operation that produced them, and a `StringHasher` shortens long names to a hash above a threshold. The map is saved and restored with the document. Source: [ElementMap.h](https://github.com/FreeCAD/FreeCAD/blob/main/src/App/ElementMap.h). The naming algorithm is described in the realthunder wiki, whose author wrote the mitigation that FreeCAD 1.0 incorporated: [realthunder wiki](https://github.com/realthunder/FreeCAD_assembly3/wiki/Topological-Naming). The 1.0 announcement says the mitigation is "a solid, working, reliable toponaming solution" in Sketcher and PartDesign, "progressively extended to everything else", and that it is "not finished" ([FreeCAD 1.0 announcement](https://freecad.github.io/Website/news/freecad-version-1-0-released/)). The official FreeCAD wiki page on the problem blocked automated access, so I did not read it. **Lesson:** a tagged mapped name plus history is the right direction, and it is still hard to get fully right.

**Onshape (queries and IDs).** Onshape uses persistent operation IDs and query objects. A query is transient, robust (`makeRobustQuery`) or tracked (`startTracking`). An ID component can be unstable and then needs external disambiguation. These terms come from Onshape staff and users in the forum thread ([forum thread](https://forum.onshape.com/discussion/28627/please-explain-externally-disambiguated-transient-robust-tracked-unstable-ids-etc)). Staff say there is no plan to expose the full history model, so this is community-sourced and not official documentation. **Lesson:** a stored reference is a query over history, not a stored ID, and a robust reference is the query plus a tracking query.

**CadQuery (selectors).** String selectors such as `>Z`, `|Z`, `%Plane`, `>Y[-2]` and `not(...)` are evaluated when the script runs ([selectors](https://cadquery.readthedocs.io/en/latest/selectors.html)). Entities have no identity across rebuilds. Index-based selectors break as soon as geometry changes order, and the docs say non-linear edges are excluded by most direction filters. **Lesson:** a geometric query is a good **fallback**, but not a persistent identity.

**replicad (selectors).** The API exposes `EdgeFinder`, `FaceFinder`, filters such as `topMost` and `frontMost`, and a `TopologyMap` ([API](https://replicad.xyz/docs/api/)). The page does not mention persistent identifiers, naming or tags. **Unknown** whether `TopologyMap` gives identity across rebuilds. The P0-01 report says replicad has no history API and no persistent references ([P0-01](../RESEARCH/GEOMETRY_KERNEL_COMPARISON.md)).

**OCCT's own tools.** `BRepTools_History` stores `Modified`, `Generated` and `IsRemoved` relations between input and output sub-shapes. A removed shape cannot also be modified. Generated and modified sets are disjoint. Merging two histories composes them ([BRepTools_History](https://occt3d.com/dev/doc/refman/html/class_b_rep_tools___history.html), redirected from dev.opencascade.org). The OCAF naming guide defines evolution types PRIMITIVE, GENERATED, MODIFY and DELETE, and `TNaming_Selector::Solve` must be called after the context changes to re-find a selection ([OCAF guide](https://occt3d.com/dev/doc/overview/html/occt_user_guides__ocaf.html)). **Lesson:** OCCT's naming layer is the closest first-party precedent, and it is a history model, not a persistent ID.

### 5.2 What occt-wasm 5.27.0 actually gives us [V]

Installed from npm in `poc/P0-01/occt-wasm` (licence `(MIT OR Apache-2.0) AND LGPL-2.1-only WITH OCCT-exception-1.0`, from its `package.json`). The probe `poc/P0-08/probe/occt-history.mjs` checks the output against known geometry.

- **Positional lists are documented and decode.** `EvolutionData` says `modifiedIndexed` and `generatedIndexed` use the records `[input, subshape, count, kind, position...]`, and that `kind` is `TopAbs_ShapeEnum` (4 = face, 6 = edge). For a fillet of one vertical edge on a 20 x 20 x 10 box, the probe shows: input face 1 (x = 20) maps to result position 0 (bbox x 20, y 0 to 18), input face 3 (y = 20) to position 5, bottom to 4 and top to 1. `edgeGeneratedIndexed` maps input edge 6 to result position 2, which is the cylinder (x and y from 18 to 20). Result positions match the bounding boxes.
- **Hash lists are lossy.** The `modified` and `generated` hash arrays contain placeholder values (1 and 2), and the documentation says "Hashes are remainders and two sub-shapes can share one". Do not use them for identity.
- **Unchanged sub-shapes are absent** from the lists. The fillet probe shows input faces 0 and 2 missing from `modifiedIndexed`. The adapter has to add `same` relations itself.
- **Fillet new faces come from edges, not faces.** The cylinder is in `edgeGeneratedIndexed`, and `generatedIndexed` is empty. The provenance rule in section 5.4 must read the edge list.
- **Boolean `generatedIndexed` is decoded (corrected by P0-23).** The record layout is `[input, position, count, (kind, position) pairs]`. It lists section edges and vertices, not faces. New faces from a boolean arrive through the `modified` list of the tool's faces, and a split face appears as one `modified` record with several targets. The earlier attempt in P0-08 assumed the wrong layout.
- The binding exposes a worker wrapper (`OcctWorker`) with `terminate()`, and the `*WithHistory` variants exist for extrude, revolve, pipe, sweep, loft, fuse, cut, fillet, chamfer, draft, shell, offset, thicken, transform and others (`dist/index.d.ts`).

### 5.3 Recommended reference strategy

Three layers, in priority order. Each layer's output is one of the three explicit states in section 5.5.

**Layer 1: provenance keys carried through history (primary, stable across parameter edits).**

- A sub-shape created by feature `F` with creation label `L` gets key `F/L`. The extrude creates `f2/lat:e3` for the side face from sketch entity `e3`, `f2/cap:top` for the top cap, and so on. The label comes from the operation adapter, not from the kernel's index order.
- A sub-shape `Modified` by an operation keeps the key of its input. A sub-shape `Same` keeps its key. This is what makes keys survive a fillet on the same body.
- A sub-shape `Generated` from an input **edge** with key `K` gets key `F/gen:(K)`, which is hashed if it grows beyond 120 characters. A fillet face from edge `f2/cap:top&f2/lat:e1` is `f3/gen:(f2/cap:top&f2/lat:e1)`.
- An **edge key** is the sorted pair of its two face keys: `f2/cap:top&f2/lat:e1`. Edges are therefore referenced through faces and need no separate identity.
- A split and a merge have the rules in section 5.4.

**Layer 2: stored geometric query (reserved for the next phase).** `TopoRef.query` (for example "planar face, normal +Z, max") can resolve a lost key by re-running a semantic query, as CadQuery and Onshape do. The schema has the field. The POC resolver does not use it yet. This is the next extension, and it matters for the "lost" case when a sketch entity is deleted and redrawn.

**Layer 3: geometric fingerprint (fallback, always stored).** Each reference stores the last `Fingerprint`: geometry class, area or length, centroid, axis, and (for a fillet face or hole) radius. Scoring is in `provenance.ts`. The weights (0.4 area, 0.3 length, 0.3 centroid with a 5 mm scale, 0.3 axis) are heuristics that have not been tuned on real models.

**What is persisted:** the creator feature id, the key, the fingerprint, the cardinality, and the optional query. **What is not:** kernel tokens, positional indices, the resolved targets. Those are recomputed each regeneration from keys, so a saved file never contains a stale index.

### 5.4 Resolution algorithm

```text
resolve(ref, body):                                  // body = tracked sub-shapes after the previous feature
  exact    = sub-shapes of ref.type whose key == ref.key
  if |exact| == 1                -> resolved(key)
  if ref.key in body.aliases     -> resolved(alias)           // a merge absorbed this key
  family   = sub-shapes whose key starts with ref.key + "~"    // split pieces
  if |family| == 1               -> resolved(family)
  if |family| > 1:
      ref.cardinality == many    -> resolved(all family, sorted by index)
      otherwise                  -> ambiguous(split, family)
  scores   = fingerprintScore(ref.fingerprint, c.fingerprint) for every candidate c of ref.type
  best, second = top two scores
  if best < 0.9                  -> lost(no-fingerprint-match)
  if best - second < 0.05        -> ambiguous(fingerprint-tie, all within 0.05 of best)
  else                           -> resolved(best, method = fingerprint)
```

- `resolved(fingerprint)` is accepted but should raise a **rebound** notice in the UI, so the user can see that a key was lost and a geometric match was used. Update the stored fingerprint on the next save.
- `ambiguous` and `lost` put the feature in `referenceIssue`. The UI highlights the candidates (`ambiguous`) or the last known geometry (`lost`), and the user picks or re-selects.
- `ref.key` is never modified by resolution. A rebind changes the fingerprint only, and the key is repaired by the user's next pick or explicit rebind command.

**Splits.** A face split into `n` pieces gets keys `K~0` ... `K~(n-1)`, ordered by centroid (x, then y, then z). A single reference to `K` is ambiguous with reason `split`, and the candidates are the pieces. A `many` reference (for example fillet on "all the pieces of this face") resolves to every piece. The centroid order is deterministic for a given geometry but **inferred** to be stable across small parameter changes. Not verified on a real split.

**Merges.** When faces `K1` and `K2` become one face (for example `unifySameDomain`), the output gets the smaller key as primary, and the larger key goes into `aliases`. A reference to the larger key resolves through the alias with method `alias`. Test `a merged face resolves its alias keys` checks this. The fake kernel models the merge as two `modified` relations pointing at one output.

**Deleted.** A key that is absent from the output and has no alias or family is looked up by fingerprint. If nothing scores above 0.9 it is `lost`.

**Edges through faces.** An edge key depends on its face keys, so a split of a face changes the keys of its edges. That is correct: the edge's identity really did change. The cost is that a fillet on an edge of a split face has to be re-picked, which the UI should make cheap.

**Test coverage.** `provenance.test.ts` covers exact, alias, family (single and many), fingerprint (accepted and tie), lost, and geometry-class mismatch. `regen.test.ts` covers the fillet's generated keys, which are carried through a regeneration. The split and merge paths are tested at the kernel level, not through a whole feature, because the POC has no split or merge feature yet.

### 5.5 States

```ts
type ResolveResult =
  | { state: 'resolved';   targets: number[]; method: 'key' | 'alias' | 'family' | 'fingerprint'; score?: number }
  | { state: 'ambiguous';  candidates: number[]; reason: 'split' | 'fingerprint-tie' }
  | { state: 'lost';       reason: 'no-key' | 'no-fingerprint-match' };
```

The regenerator puts a feature in `referenceIssue` for `ambiguous` or `lost` and never picks a target silently. Downstream features are `blocked`.

### 5.6 Why not keep the OCCT history chain alone?

A chain of positional maps, with one map per feature, is what `TNaming` does. I infer that a missing entry in such a chain is easy to miss, because the probe shows unchanged faces are absent from the lists and nothing marks them as lost. Keys make each step checkable: a key is either present or not, and an absence is a visible state. The chain stays in the design as the source of the key propagation, but the reference itself is the key.

## 6. The GeometryKernel interface

Normative code: `poc/P0-08/src/kernel.ts`.

```ts
export type ShapeToken = string;                              // valid only in the session that issued it. Never persisted.

export interface SubshapeAddr { readonly input: number; readonly kind: TopoType; readonly index: number }
export interface OutAddr { readonly kind: TopoType; readonly index: number }
export type HistoryRelation = 'same' | 'modified' | 'generated' | 'deleted';
export interface HistoryMapping { readonly relation: HistoryRelation; readonly from: SubshapeAddr; readonly to: readonly OutAddr[] }

export interface OutSubshape {
  readonly kind: TopoType; readonly index: number;
  readonly fingerprint: Fingerprint;
  readonly origin?: string;                                   // creation label, e.g. 'cap:top' or 'lat:e3'
  readonly faces?: readonly [number, number];                 // edges only: adjacent face indices
}

export interface KernelResult {
  readonly shape: ShapeToken;
  readonly faces: readonly OutSubshape[];
  readonly edges: readonly OutSubshape[];
  readonly history: readonly HistoryMapping[];
}

export type KernelOp =
  | { op: 'extrudeRect'; width: number; height: number; depth: number; sideOrigins: [string, string, string, string] }
  | { op: 'fillet'; radius: number; edges: readonly SubshapeAddr[] }
  | { op: 'chamfer'; distance: number; edges: readonly SubshapeAddr[] }
  | { op: 'splitFace'; face: number }
  | { op: 'unifyFaces'; a: number; b: number };
// The real op set grows with the schema: extrude (profile), revolve, boolean, hole, shell, pattern.

export interface GeometryKernel {
  readonly sessionId: string;
  readonly capabilities: { readonly name: string; readonly history: boolean };
  run(op: KernelOp, inputs: readonly ShapeToken[], options?: { signal?: AbortSignal }): Promise<KernelResult>;
  release(token: ShapeToken): Promise<void>;
  dispose(): Promise<void>;
}
```

### 6.1 Rules for any binding

1. **Operations are the unit of work.** The document layer builds a `KernelOp` from a feature. It never calls the binding's booleans or fillets directly.
2. **History is positional and complete for changed sub-shapes.** Unchanged sub-shapes must be reported as `same`. For OCCT this means the adapter runs `IsSame` over the input and output lists after each operation. OCCT's own lists omit unchanged sub-shapes (section 5.2).
3. **Fingerprints are computed by the kernel**, once, when the result is produced. The document layer does not call the kernel for geometry data it could store.
4. **Creation labels come from the operation adapter.** For an extrude, the adapter maps each lateral face to the sketch entity of the profile edge it came from. This is what makes `lat:e3` a stable label, and the kernel's face index order is not used.
5. **Cancellation:** the signal is checked before the operation starts. A running operation is not interrupted (section 3.5).
6. **Capabilities:** `history: false` is allowed. Then the regenerator must resolve references by fingerprint only, and the UI should say that naming is degraded. That is the honest fallback for replicad, which has no history API.
7. **Errors** are `KernelError` with a code (`FAILED_OPERATION`, `INVALID_INPUT`, `CANCELLED`). A bad fillet is `FAILED_OPERATION`, not a crash.

### 6.2 Mapping to occt-wasm 5.27.0 (inference, to be verified in P0-23)

| KernelOp | occt-wasm call (verified present in `dist/index.d.ts`) | Labels and history |
|---|---|---|
| extrude | `extrudeWithHistory`, with `inputFaceHashes` (hashes, not identity) | Use `firstShape`, `lastShape` and `spineGeneratedIndexed` for cap and lateral labels |
| fillet | `filletWithHistory` (decoded for one edge, section 5.2) | `edgeGeneratedIndexed` gives the new face; `modifiedIndexed` gives the touched faces |
| chamfer | `chamferWithHistory` | As fillet, to be verified |
| boolean | `fuseWithHistory`, `cutWithHistory`, `intersectWithHistory` | `generatedIndexed` **not decoded** (section 5.2) |

Results cross the worker boundary through Comlink-style RPC. The occt-wasm worker wrapper is a hand-curated subset (its own comment says so), so the adapter maps only the methods it needs. Comlink is Apache-2.0 (registry, [V]).

## 7. Persistence and autosave

Normative code: `poc/P0-08/src/persistence.ts`.

### 7.1 Project file

```ts
interface ProjectEnvelope {
  format: 'sketch-studio.project'; formatVersion: 1;
  schemaVersion: number;          // copied from the document, for quick inspection
  savedAt: string;                // ISO time
  checksum: string;               // over the canonical (sorted-key) JSON of the document
  document: ModelDocument;
}
```

- `parseProject()` accepts the envelope or a bare document from earlier prototypes. A checksum mismatch is refused with `CHECKSUM`, so a damaged or hand-edited file is never opened silently. The POC uses FNV-1a. The app should use SHA-256 with `crypto.subtle`.
- The document is always passed through `migrateDocument()`, so the in-memory type is always the current schema.
- Tests: round trip is equal, damaged file is refused, newer schema is refused, a v1 file migrates, and an unknown feature kind survives intact.

### 7.2 IndexedDB layout (design, not yet built)

Database `sketch-studio`, with three object stores:

| Store | Key | Value | Written |
|---|---|---|---|
| `projects` | project id | envelope text and metadata | on explicit save |
| `autosave` | project id | `{ revision, savedAt, text }` | debounced after committed transactions |
| `snapshots` | `[project id, savedAt]` | envelope text and a label | on explicit "version snapshot" |

- `idb` (ISC, version 8.0.4, [V] registry) is a thin promise wrapper over IndexedDB and is the suggested dependency. Dexie (Apache-2.0, 4.4.7) is the alternative if queries grow. Both are small. Neither was measured in this mission.
- Each write is one IndexedDB transaction. A crash leaves the old or the new record, never half of one.
- The mesh, the kernel data and the regenerated result are **not stored** (spec section 12). The document is small and is reopened by regenerating.

### 7.3 Autosave and recovery policy

- Autosave is debounced, about 1 to 2 seconds after the last committed transaction. A `preview` never triggers it.
- `revision` increases with each committed transaction. `MemoryProjectStore.putAutosave` refuses to replace a newer record with an older one (test). The IndexedDB store must do the same check inside its transaction.
- On startup, if the autosave revision is above the saved revision, the app offers recovery. If the autosave record fails the checksum it is kept as a damaged copy, not deleted.
- An explicit save clears the autosave record.

### 7.4 Durability and eviction

- WebKit's storage policy says script-writable storage can be evicted when the origin has not been used for some time, under storage pressure, or on an LRU basis, unless the origin is persistent. Origins are excluded from eviction while they have an active page, or when persistence is granted, which WebKit decides by heuristics such as being a Home Screen web app ([WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/), 2023). The article does not give the "7-day" figure that some sources quote, so I have not used it. **Unknown** for other browsers.
- Therefore the app should call `navigator.storage.persist()` after a user action, and must offer **export** (the envelope as a file) and import. Export is the durability guarantee; IndexedDB is the convenience.

### 7.5 Cloud synchronisation later

The patch list from section 4 is already a log of changes. A later sync can store `(baseRevision, patches)` and merge them, without changing the document format. This is noted, not built, because spec section 12 says cloud is not an initial requirement.

## 8. Module layout for the app (proposal)

```text
src/domain/            pure TypeScript, no React, no three.js, no kernel import
  schema.ts            types and migrateDocument (from poc/P0-08/src/schema.ts)
  expr.ts units.ts     expression language
  graph.ts regen.ts    dependency graph, orchestration (kernel injected)
  provenance.ts        keys, resolution
  history.ts           immer-based DocumentHistory
  persistence.ts       envelope; IndexedDB adapter lives in src/storage/
src/kernel/            GeometryKernel interface and the occt-wasm adapter
src/workers/           kernel.worker.ts (module worker, owns OcctKernel)
```

This follows the CLAUDE.md engineering rules: CAD logic stays out of React, geometry runs in a worker, and no triangle index or transient kernel ID is persisted. The AI assistant calls the same `transact()` and `preview()` as the UI (section 4).

## 9. Tests and how to run them

```bash
cd poc/P0-08
npm install
npm run typecheck     # tsc, strict, erasableSyntaxOnly
npm test              # node --test test/*.test.ts (type stripping, Node 25.9.0)
npm run probe:occt-history   # decodes occt-wasm 5.27.0 history against a known box fillet
node --experimental-strip-types probe/orchestrator-cost.mts   # orchestration cost, synthetic 20 and 200 features
```

Result on 2026-12-14: `npm run typecheck` clean; `npm test` 58 of 58 passing. Files and tests:

| File | Lines | What it proves |
|---|---|---|
| `src/expr.ts`, `src/units.ts` | 512, 60 | Unit rules, precedence, error codes and spans, closed function set |
| `src/schema.ts`, `src/fixtures.ts` | 378, 144 | Migration chain, unknown kinds kept, sample document with two bodies |
| `src/graph.ts` | 269 | Edges, body chain, Tarjan cycles, dirty closure, deterministic order |
| `src/kernel.ts` | 309 | Fake kernel with positional history: fillet (modified, generated, same), merge, split, failure |
| `src/provenance.ts` | 135 | Keys, aliases, families, fingerprint scoring, resolved, ambiguous and lost |
| `src/regen.ts` | 595 | Incremental regeneration, cache, cancellation, failures, last valid, cycles, configurations |
| `src/history.ts` | 98 | Transact, undo, redo, AI batch, preview, no-op |
| `src/persistence.ts` | 136 | Envelope, checksum, future schema, migration, autosave monotonic |

The POC is a prototype: no UI, no real kernel in tests, no solver. Its fake kernel is a model for provenance logic, not evidence about OCCT geometry. The OCCT evidence is only the probe in section 5.2.

## 10. Open questions, risks and follow-ups

| # | Item | Status | Owner mission |
|---|---|---|---|
| 1 | occt-wasm boolean `generatedIndexed` layout | Resolved by P0-23, see section 5.2 | P0-23 |
| 2 | Fingerprint thresholds (0.9 score, 0.05 margin, weights) | **inference**, untested on real models | P0-27, P0-28 |
| 3 | Split and merge keys on a real OCCT split or `UnifySameDomain` | **inference**, fake kernel only | P0-23 |
| 4 | Orchestrator cost above about 200 features (superlinear) | Measured to 200. Sort-based topological order is the likely cause | P0-27 (heap-based order) |
| 5 | In-flight cancellation and cost of a worker restart | Design only. Needs a measured long operation | P0-30 |
| 6 | Token release and cache eviction (refcount with the viewport) | Not implemented. Tokens leak in the POC until `dispose()` | P0-27 |
| 7 | Cache key hash (FNV-1a 32-bit in POC) | Use SHA-256 or full strings in the app | P0-27 |
| 8 | Migration fixtures in `tests/fixtures/` | Not created | P0-27 |
| 9 | Licence: occt-wasm is `(MIT OR Apache-2.0) AND LGPL-2.1-only WITH OCCT-exception-1.0`. Its LGPL part needs the notice and the source location in the app | Verified in its `package.json`. Legal reading is for P0-14 | P0-14 |
| 10 | Browser behaviour of IndexedDB, Web Locks and `storage.persist()` in Chrome and Safari | Not tested. WebKit policy read only | P0-27 or a QA mission |
| 11 | Query-based fallback (`TopoRef.query`) | Schema field only; resolver does not use it | Phase 2 |
| 12 | `FreeCAD` 1.0 limitations for fillets and chamfers | Reported as "not finished", no specific list read | later |

Not done in this mission, and why: the UI, the real kernel adapter in a worker, the sketch solver integration, and the full feature set (revolve, boolean, hole, shell, pattern). Each depends on P0-23 and the solver mission.

## 11. Sources

Local (this repository):
- `ai_native_parametric_cad_spec.md`, sections 4.3, 5.3, 5.4, 6.1, 6.3, 6.6, 7, 12, 14.
- `docs/notes/RESEARCH/SKETCH_SOLVER_COMPARISON.md` (P0-05).
- `docs/notes/RESEARCH/GEOMETRY_KERNEL_COMPARISON.md` (P0-01), for the binding recommendation.
- `poc/P0-03/results.json` (fillet timing, Node).
- `poc/P0-08/` (this mission's prototype, all paths above).

Verified by me at the source:
- FreeCAD `ElementMap.h`: https://github.com/FreeCAD/FreeCAD/blob/main/src/App/ElementMap.h
- FreeCAD 1.0 announcement: https://freecad.github.io/Website/news/freecad-version-1-0-released/
- realthunder FreeCAD_assembly3 wiki, Topological-Naming: https://github.com/realthunder/FreeCAD_assembly3/wiki/Topological-Naming
- Onshape forum thread on IDs: https://forum.onshape.com/discussion/28627/please-explain-externally-disambiguated-transient-robust-tracked-unstable-ids-etc
- CadQuery selectors: https://cadquery.readthedocs.io/en/latest/selectors.html
- replicad API: https://replicad.xyz/docs/api/
- OCCT `BRepTools_History` (served from): https://occt3d.com/dev/doc/refman/html/class_b_rep_tools___history.html
- OCCT OCAF user guide: https://occt3d.com/dev/doc/overview/html/occt_user_guides__ocaf.html
- WebKit storage policy: https://webkit.org/blog/14403/updates-to-storage-policy/
- occt-wasm 5.27.0 installed package: `poc/P0-08/node_modules/occt-wasm/` (`dist/index.d.ts`, `dist/types.d.ts` `EvolutionData`, `dist/worker.d.ts`, `package.json`).
- npm registry data (`npm view`, 2026-12-14): mathjs 15.3.0, expr-eval 2.0.2, peggy 5.1.1, chevrotain 13.3.0, ohm-js 17.5.0, immer 11.2.14, idb 8.0.4, dexie 4.4.7, comlink 4.4.2.

Claims not verified:
- FreeCAD wiki "Topological naming problem" (blocked by bot protection when fetched). FreeCAD release notes 1.0 (not read).
- Onshape official FeatureScript documentation on queries (thin and not read; forum only).
- Behaviour of replicad's `TopologyMap` across rebuilds.
- Boolean history in occt-wasm (section 5.2).
- Safari IndexedDB eviction periods other than what the WebKit article states.
