# AI CAD instruction system

**Status:** reviewed direction; implementation has not started.
**Reviewed:** 2026-12-21.

This document adapts the supplied *AI-Native CAD Instruction System* brief to the current repository. The brief is a strong basis for the next stage: it keeps the native document and kernel authoritative, treats the IR as a safe instruction and patch format, and reuses preview, transactions and undo. The amendments below avoid duplicating completed research and resolve a few mismatches with current project architecture.

## Goal

Let the assistant create and selectively edit complex parametric models through a typed, composable instruction program. Compile accepted instructions into ordinary native document features so sketches, parameters, dependencies, regeneration, preview, undo and persistence continue to work as CAD features rather than opaque geometry or executable model code.

The assistant must not run arbitrary JavaScript or Python, or call OCCT directly. The application validates every proposal and remains authoritative about whether it is valid.

## Current foundation

- `packages/kernel` isolates the pinned `occt-wasm` 5.27.0 binding behind an app-owned API and worker.
- `packages/document` owns the persistent model, typed feature records, parameters and expressions, dependency graph, regeneration, topology references, preview support, history and persistence.
- `apps/web/src/assistant/cad/tool-bridge.ts` validates existing tool inputs, creates model previews, waits for Apply/Discard and commits through document history.
- AI tools already support inspection, a named-parameter edit, rectangle/circle/polygon extrusion, a circular through-hole and sketch-profile revolve.
- Many additional native feature kinds exist, but their completeness and usability as AI operations vary.

See [`../ARCHITECTURE.md`](../ARCHITECTURE.md), [`../DECISIONS.md`](../DECISIONS.md) ADR-002 and ADR-006, and [`../RESEARCH/GEOMETRY_KERNEL_COMPARISON.md`](../RESEARCH/GEOMETRY_KERNEL_COMPARISON.md).

## Kernel and higher-level library review

**Recommendation: retain `occt-wasm` and the current adapter for this work.** The project already has a browser-compatible OCCT worker, a broad native document model and feature history around the kernel. An established language/library would not by itself provide the app’s constraint solver, persistent feature history, document semantics, preview, undo, or stable reference policy.

The repo’s existing kernel comparison and `docs/RESEARCH/notes/P0-03-brepjs.md` already test and assess brepjs. That assessment found useful construction APIs but no persistent feature-history document, no default constraint solver, and no dependency-driven regeneration. Therefore the supplied brief’s new kernel ADR and repeated brepjs prototype are not first steps. Reopen the decision only if a concrete, currently blocked product requirement demonstrates a material benefit that outweighs migration and document compatibility costs. Selective use inside `packages/kernel` remains governed by ADR-002.

CadQuery/build123d and OpenSCAD remain useful design references. They are not production runtime proposals for this browser TypeScript application in the initial work.

## Architecture and source of truth

```text
User request
  -> assistant inspection and capability discovery
  -> versioned CAD IR program or typed patch
  -> schema, semantic, unit, dependency and reference validation
  -> IR compiler / patch planner
  -> shared native CAD operation API
  -> packages/document transaction and regeneration
  -> packages/kernel worker
  -> geometry validation, preview and impact report
  -> user Apply / Discard
```

- The native `ModelDocument` remains the persistent source of truth.
- The IR is a versioned, serializable proposal and change format, not a second mutable document or an executable language.
- The compiler calls the same typed CAD operations as the UI and migrated legacy tools. It must not import kernel bindings or build features by unchecked object mutation.
- Program IDs should map to stable native feature, parameter, sketch-entity and constraint IDs. Display names and list positions are not identity.
- Decide in the first prototype how to preserve source mapping for AI-authored instructions. Prefer native IDs and minimal metadata over storing a competing second model. If the UI later shows a code view, make it a projection/edit surface for the native model and clearly report anything it cannot represent losslessly.
- Existing `TopoRef` and resolver policy are reused. Do not introduce a promise that arbitrary faces/edges remain stable. Missing or ambiguous references fail visibly; never substitute a similar-looking subshape silently.

## Initial representation

Start with a typed JSON-compatible AST. Keep a human-readable rendering optional and secondary until the schema and patch semantics have proven themselves. Do not accept arbitrary source code.

The first version should define:

- `schemaVersion` and explicit units;
- stable program element IDs;
- named parameters and the existing controlled expression system;
- sketch planes, supported sketch entities and supported constraints;
- feature operations and explicit references/dependencies;
- a complete program for new models and revision-bound patches for edits.

Use the existing unit-aware expression machinery where it meets the IR contract. Extend it only for a verified gap; do not add a second expression evaluator. Validate dimensional compatibility, cycles, uniqueness and operation maturity before geometry execution.

Patch inputs should be typed operations (for example `set_parameter`, `add_feature`, `add_sketch_geometry`, `add_constraint`, `suppress_feature`). Avoid a generic shallow `modify_feature` merge that can violate discriminated feature invariants. Every patch must name its base document content/revision token. The current architecture says numeric revisions order work only within one session, so a bare session counter is not enough to reject stale proposals across reopen or concurrent sessions. Reject or explicitly rebase/revalidate stale patches.

The impact report must come from actual compiler and regeneration results: changed, regenerated, unaffected, removed, warnings and errors. A discarded or failed proposal must leave committed state unchanged.

## Capability discovery and assistant flow

Use a machine-readable registry tied to executable typed CAD operations. Each capability states its input schema, required references, units and limits, output feature type, maturity, known limitations, preview/regeneration support and examples. Feature schema presence alone is not proof of support.

The assistant flow is:

1. Inspect the current model and obtain a base document token.
2. Discover only relevant operations and constraints.
3. Propose a complete program or a targeted typed patch.
4. Validate schema, units, semantics, references and dependencies.
5. Compile through shared CAD operations and regenerate affected features.
6. Validate the document and geometry and build a preview plus impact report.
7. Ask for Apply/Discard; commit only Apply through existing transaction/history.
8. Return structured diagnostics on failure and permit only bounded correction attempts.

Legacy tool calls stay available during migration and should be refactored to use the same operations. Do not add new one-off assistant tools except to close a short-term parity gap. Deprecate a legacy tool only after tests demonstrate equivalent instruction-program coverage.

## Phased delivery plan

### 0. Focused repository mapping and design closure

Map the AI bridge, existing tool implementations, native operation paths, feature maturity, expressions, stable IDs, regeneration and preview/undo behavior. Link the completed kernel/brepjs evidence above rather than repeating it. Record any genuinely unresolved architecture choice in an ADR.

**Done when:** each initial IR operation maps to a real native operation and its current validation/tests are known; a decision is recorded for source mapping and stale-patch tokens; unsupported or incomplete operations are clearly excluded.

### 1. Minimal IR and compiler vertical slice

Implement versioned types, runtime schema validation and a pure or headless compiler boundary in `packages/ai` or a focused package that does not depend on UI or OCCT. Start with named parameters, origin-plane rectangle/circle sketches, a through-hole, extrusion, and parameter edits—operations already represented in the app. Use a small plate with two holes as the initial creation case, plus a targeted width or hole-position edit.

**Done when:** a valid program compiles to native inspectable features; invalid values/references/cycles fail with structured diagnostics; the resulting model regenerates through existing document/kernel paths; save/reopen, preview/discard/apply and undo are verified; unrelated IDs survive a targeted edit.

### 2. Revision-aware patch planning

Add typed patches and impact reporting against an explicit base content/revision token. Reuse the existing dependency graph and regeneration caching. Cover add/modify/remove only where the native document can preserve invariants safely.

**Done when:** stale patches fail or are explicitly revalidated; failed preview cannot mutate committed state; changed and unaffected elements are reported from actual results; apply/discard/undo/redo work end to end.

### 3. Capability registry and assistant integration

Expose compact operation discovery and schema lookup through the bridge. Let the assistant create programs and propose patches, use actionable compiler errors for bounded retries, and route legacy tools through shared operations.

**Done when:** unsupported or immature operations are never advertised as supported; the context is bounded to relevant operations; legacy and IR paths produce equivalent native structures for covered cases.

### 4. Representative complex-model benchmark and coverage growth

First stabilize a small mounting plate benchmark. Then grow to the proposed mounting bracket with ears, holes, ribs and fillets as those operations pass their own maturity checks. Evaluate geometric validity, dimensions, edit locality, regeneration, error recovery and user confirmation—not just valid JSON or visual similarity. Expand operations in the order supported by product priorities and native implementation maturity.

**Done when:** benchmark cases are reproducible and report both geometry and parametric/edit quality; models remain editable and targeted revisions preserve unrelated structure.

### Later, separate workstreams

STEP reconstruction, image-to-CAD, large external datasets and model training are follow-on work, not prerequisites for the first instruction system. Keep imported B-rep geometry distinct from inferred feature history; mark reconstructed intent as inferred with evidence/confidence. Establish a benchmark baseline before considering fine-tuning.

## Review notes on supplied brief

The brief is strong on safety boundaries, native-document authority, typed patches, capability discovery, verification and avoiding a premature kernel rewrite. Adjustments needed before implementation:

1. **Phase 0 duplicates existing work.** ADR-002 and the kernel/brepjs research are already in the repository. Focus Phase 0 on mapping current AI operations to native APIs and identifying maturity gaps.
2. **Kernel/library conclusion is mostly settled.** Keep the current adapter unless new evidence materially changes the tradeoff; brepjs was assessed as an optional kernel-layer helper, not a replacement document system.
3. **Revision numbers are session-local.** Patches need a content-aware token or an explicit base-document check, not just an integer revision.
4. **Avoid a second editable source of truth.** Program-to-feature ID mapping and the future code-view round trip need explicit design. A JSON AST alone does not solve durable, intuitive editing of arbitrary existing documents.
5. **Reference stability must match the current policy.** The app already uses provenance keys/fingerprints and explicit ambiguous/lost states. Do not promise semantic face/edge identity beyond demonstrated resolver behavior.
6. **The benchmark order was inconsistent.** The original brief puts a rib/fillet bracket before its operation-expansion phase. First use a plate/hole vertical slice from existing operations; add bracket scope as coverage matures.
7. **Do not make the full benchmark/training program block the core feature.** Import reconstruction, dataset collection and fine-tuning are valuable but separate later workstreams.
8. **Verification gates should be proportional.** Require relevant typechecks, unit/integration/geometry/UI checks per change and report what ran; do not require unrelated full suites for every small documentation or schema mission.

