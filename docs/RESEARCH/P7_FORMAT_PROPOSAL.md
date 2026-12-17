# P7 format proposal: step kinds for sweep, loft, helix, thread, import, split, delete body and extrude to a plane

Status: implemented in mission P7-00 (branch `p7-00-format`). Types, validation, graph rules, migration and tests only. No geometry and no dialogs. For the decision record (ADR).

Authorised by the user in chat on 2026-12-17: the format changes listed here, and nothing beyond them.

## Decision

1. **Additive, version stays 1.** Seven kinds and one extent are added. No existing field changes. `SCHEMA_VERSION` stays 1, because a bump would change the `schemaVersion` written into every saved file, and files saved before P7-00 must still save byte for byte. This follows ADR-013 ("the change only adds a kind").
2. **Unknown kinds keep their safe path.** A kind this build does not know is still wrapped as `unknown`, kept verbatim, and reported as unsupported. Only the kinds in `packages/document/src/schema/kinds/index.ts` are new.
3. **Strict at load and at edit.** A feature of a new kind with a malformed stored form refuses the file (`INVALID_DOCUMENT`) or the edit (`INVALID_FEATURE`), with the problem in plain words. Older kinds are not validated by this rule.
4. **Sizes are expressions.** Literals are unit-checked and signed at once. An expression that names a parameter is parsed at once (a syntax error is reported) and unit-checked when the feature is built.
5. **References are provenance names.** Faces and edges are `TopoRef`s (creator feature, key, fingerprint). A hole is named by its feature id and its centre point. No triangle numbers, no kernel ids.
6. **Each kind is one file.** `schema/kinds/<kind>.ts` holds the rules, the default name and the body facts. `regen/kinds/<kind>.ts` holds the regeneration stub, which fails with `NOT_BUILT_YET` and the message "<Name> is not built yet.". The feature mission replaces only its own regen file.

## The kinds

| Kind | Stored fields (summary) | Body facts (graph) | Default name | Regen stub |
|---|---|---|---|---|
| `split` | `target` body, `plane` (PlaneRef), `keep` both or one, `flip` | writes `target`; creates its own body when `keep: both` | Split | regen/kinds/split.ts |
| `deleteBody` | `bodies` (ids) | consumes `bodies` (not when suppressed); writes and creates nothing | Delete body | regen/kinds/delete-body.ts |
| `sweep` | `profiles`, `path` (edges, sketch curves, or a helix), `corner` mitre or round, `orientation` follow, upright or fixed, `twist?` (angle, needs fixed), `operation`, `target?` | as extrude: creates for newBody, else writes `target` | Sweep | regen/kinds/sweep.ts |
| `loft` | `profiles` (2 or more, in order), `endPoint?` (a vertex, or a sketch point), `ruled`, `operation`, `target?` | as extrude | Loft | regen/kinds/loft.ts |
| `helix` | `start` (radius about an axis, or a circular edge), `pitch`, `size` (turns or height), `hand`, `endRadius?` | none (a curve) | Helix | regen/kinds/helix.ts |
| `thread` | `target` body, `threadType` external or internal, `subject` (cylindrical face, or a hole's centre), `standard`, `size`, `pitch`, `length` (length or full), `hand`, `clearance` (zero or more), `representation` drawn or real | writes `target` | Thread | regen/kinds/thread.ts |
| `import` | `source` (see below) | creates its body | Import | regen/kinds/import.ts |
| extrude extent `toPlane` | `plane`, `offset?` | as the extrude (`toFace` beside it) | (extrude) | regen/features.ts calls regen/kinds/extrude-to-plane.ts |

Split sides: the side the plane's normal points away from keeps the target's id; the other side takes the feature's id. `flip` swaps the two. `keep: one` keeps only the side that keeps the target's id, so the feature creates no body. A side stays one body even when the target has several solids (regeneration to enforce).

Helix as a path: sweep has a third path form, `helix`, so a helix can be a sweep path. Sweep's path also takes ordered edges (`TopoRef`s) or ordered sketch curves.

Import source:
```
source: { fileName (a name, never a path), format: step | stl | 3mf, units: mm | cm | m | in,
          sha256 (64 lower-case hex), bytes (integer), storage: 'blob' }
```
STEP is a solid. STL and 3MF are mesh bodies (measure and display, no booleans); the feature agent decides the body kind from `format`.

Naming: `taper` is stored as `endRadius`, the kernel's name. The upright orientation uses world +Z, as the kernel does, so `up` is not stored.

## Import data: where the bytes are kept (proposal, not made)

Rule: the project stays one file, and autosave never rewrites megabytes at every edit.

- **The document holds only the reference.** `ImportSource` holds the hash, the size and `storage: 'blob'`. The document stays small JSON.
- **Blobs live beside the project, keyed by SHA-256.** A new IndexedDB object store, `blobs`, holds each file once, written only when its hash is new and never rewritten. Autosave and snapshots copy the JSON only, so they never copy the bytes. A blob is removed only when no saved project, autosave or snapshot refers to its hash.
- **The exported project file stays one file.** It is envelope format version 2, with a `blobs` section (hash to base64 bytes), written only on export. Import checks each blob against its hash. The envelope checksum still covers the document.
- **Size.** The 10 MB cap (`MAX_PROJECT_BYTES`) counts the base64 bytes. A 4.8 MB STEP becomes about 6.4 MB, so the cap needs a decision for imports.
- **Rebuild on open.** The regenerator needs the bytes. They come through an injected getter (`sha256 -> bytes`) in the worker, so the document engine stays headless. A missing blob is a reportable state (`BLOB_MISSING`), never a silent skip.

Changes this needs in `packages/persistence` (described, not made): the new object store and its IndexedDB upgrade, blob put and get on `ProjectStore`, envelope version 2 for export and import, and the size rule for imports. That is a separate mission.

Rejected: base64 in the document (rewrites megabytes at each autosave, and a third bigger); a file outside the project (the project is no longer one file).

## Ownership map

Frozen by P7-00 (change only through a contract mission, not from a feature): `packages/document/src/schema/types.ts`, `schema/kinds/index.ts`, `schema/kinds/common.ts`, `schema/kinds/spec.ts`, `schema/migrate.ts`, `graph/graph.ts`, `regen/features.ts` (dispatch and `writesTarget`), `regen/regenerator.ts` (finalWriters), `edit/commands.ts`, `src/index.ts`, `apps/web/src/modelling/feature-model.ts` (labels).

Feature files (one agent each; each agent touches only its row):

| Feature | Document files | Kernel (existing branch) | Other |
|---|---|---|---|
| split | `regen/kinds/split.ts`, `schema/kinds/split.ts`, `tests/split-*.test.ts` | no split operation on r6-01 (booleans, or a new contract op: report) | apps/web dialog file |
| deleteBody | `regen/kinds/delete-body.ts`, `schema/kinds/delete-body.ts`, tests | none | apps/web dialog file |
| sweep | `regen/kinds/sweep.ts`, `schema/kinds/sweep.ts`, tests | r6-01 `sweep.ts`, `contract.ts` (sweep op) | apps/web dialog file |
| loft | `regen/kinds/loft.ts`, `schema/kinds/loft.ts`, tests | r6-01 `loft.ts` | apps/web dialog file |
| helix | `regen/kinds/helix.ts`, `schema/kinds/helix.ts`, tests | r6-01 `helix.ts` | apps/web dialog file |
| thread | `regen/kinds/thread.ts`, `schema/kinds/thread.ts`, tests | none yet (R6-03: groove and cosmetic helix) | apps/web dialog file |
| import | `regen/kinds/import.ts`, `schema/kinds/import.ts`, tests | `importStep` on main; STL and 3MF later | packages/persistence blob store (separate mission) |
| extrude to plane | `regen/kinds/extrude-to-plane.ts`, `schema/kinds/extent-to-plane.ts`, tests | none | apps/web extent dropdown (feature-forms) |

Two agents never share a file in this table. Shared kernel contract changes (`contracts/kernel.ts`) need a contract mission first.

## Decisions for the user

1. Confirm: no schema version bump, so old files stay byte for byte (see Decision 1).
2. Confirm the helix as a sweep path, which goes beyond the edges and sketch curves in the brief.
3. Confirm loft takes one end point (vertex or sketch point), not start and end.
4. Confirm split `keep: one` semantics (keeps the side that keeps the target's id).
5. Import size cap for the envelope (see above) and whether blobs need a garbage rule in snapshots.
6. Thread clearance and the standards list (the ISO-metric default is the first version).
