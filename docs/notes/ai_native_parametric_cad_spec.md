# AI-Native Parametric CAD --- Product & Implementation Specification

**Status:** Initial engineering brief\
**Primary implementation environment:** Claude Code\
**Supervising model:** Claude Opus\
**Primary implementation model:** Claude Haiku\
**Target:** Local-first, browser-based parametric CAD with integrated AI
assistance

------------------------------------------------------------------------

# 1. Project vision

Build a professional browser-based parametric CAD application inspired
by Onshape and Fusion 360, with an integrated AI design assistant.

The application must support two equally important workflows:

1.  **Traditional CAD:** users manually create sketches, apply
    constraints, build features, edit parameters and construct 3D parts.
2.  **AI-assisted CAD:** users describe what they want, provide
    photographs or drawings, and ask an AI model to create or modify
    fully editable parametric CAD models.

The AI must operate on the same underlying CAD system as the user.
AI-generated geometry must be represented through normal sketches,
constraints, parameters and features---not merely generated meshes.

The application should be:

-   Browser-based and responsive.
-   Local-first, with no mandatory cloud account.
-   Fast and reliable on ordinary modern hardware.
-   Built around a genuine parametric feature history.
-   Designed for 3D printing first, while retaining useful
    mechanical-engineering capabilities.
-   Able to use interchangeable local and hosted LLM providers.
-   Extensible enough to grow into a much broader CAD platform.

## Product priorities

1.  Correct parametric modelling.
2.  Reliable sketch constraint solving.
3.  Professional CAD functionality.
4.  Excellent interactive browser experience.
5.  Interchangeable AI providers.
6.  Image-to-CAD and drawing-to-CAD.
7.  3D-printing-oriented manufacturing workflows.

The initial product is for individual users. Cloud collaboration is not
an initial requirement.

------------------------------------------------------------------------

# 2. Project naming

The working project name should remain configurable until a name is
selected. Do not hard-code the name throughout the codebase; use a
central product-name/configuration location.

Potential names:

  -----------------------------------------------------------------------
  Name                                Rationale
  ----------------------------------- -----------------------------------
  **Forma**                           Short, memorable, associated with
                                      form and design.

  **Nexform**                         Suggests next-generation form
                                      creation.

  **Parametrix**                      Clearly communicates parametric
                                      modelling; technical and
                                      distinctive.

  **Kerno**                           Suggests a geometry kernel and a
                                      compact engineering tool.

  **Modulus**                         Mathematical, engineering-oriented
                                      and memorable.

  **Foundry**                         Conveys making, shaping and
                                      manufacturing.

  **Axiom CAD**                       Suggests precision, rules and
                                      geometric foundations.

  **FormaLab**                        Friendly, creative and suitable for
                                      an AI-native design workspace.

  **Spline**                          CAD-relevant, concise and visually
                                      evocative.

  **Nodal**                           Suggests geometry, relationships
                                      and connected design intent.

  **CraftCAD**                        Direct and approachable, although
                                      less distinctive.

  **Solido**                          Suggests solid modelling and
                                      finished objects.
  -----------------------------------------------------------------------

### Initial shortlist

1.  **Forma** --- strongest simple product name.
2.  **Nexform** --- strongest technology/product feel.
3.  **Kerno** --- strongest engineering-tool identity.
4.  **Parametrix** --- clearest technical description.
5.  **Foundry** --- strongest maker/manufacturing identity.

These are creative suggestions, not trademark or domain-clearance
results. Before committing to a name, check existing software products,
trademarks, package namespaces, GitHub organisations and suitable
domains. Opus should not spend substantial implementation time on
branding; use a neutral internal codename until the user confirms a
name.

------------------------------------------------------------------------

# 3. Critical development and agent-orchestration instructions

These instructions take priority over ordinary implementation
preferences.

## 3.1 Model allocation

The project must be implemented overwhelmingly by Claude Haiku, with
Claude Opus supervising and directing the work.

**Target: Haiku completes all implementation work. Opus writes no product
code.**

**Opus must work through many Haiku subagents running concurrently. A
single agent working alone is the exception and needs a reason.**

Opus is the principal architect, technical lead, project manager and
quality supervisor.

Haiku is the primary implementation workforce.

The objective is to maximise Haiku's autonomy and minimise
implementation performed directly by Opus.

### Opus responsibilities

Opus must:

-   Understand and follow this specification faithfully.
-   Establish the overall architecture.
-   Break the project into small, independently implementable missions.
-   Establish project conventions and coding standards.
-   Set up testing and verification infrastructure.
-   Delegate implementation missions to Haiku.
-   Review architecture, interfaces and critical changes.
-   Monitor progress against the roadmap.
-   Resolve architectural disagreements.
-   Identify missing requirements and regressions.
-   Direct further work until acceptance criteria pass.

Opus does not implement features itself. It writes missions, contracts,
decisions and progress records, and delegates everything else, including
research, testing, first-pass review and merging.

### Haiku responsibilities

Haiku should be treated as an autonomous engineering agent, not merely a
code-completion assistant.

Haiku must:

-   Implement assigned features.
-   Investigate existing APIs and documentation.
-   Make reasonable technical decisions within the agreed architecture.
-   Write production code.
-   Write unit, integration and regression tests.
-   Run tests.
-   Diagnose and fix failures.
-   Refactor its implementation when necessary.
-   Update documentation.
-   Report verified results to Opus.

Haiku should iterate when its first implementation fails rather than
immediately handing the work back.

## 3.2 Concurrent mission workflow

Opus must operate a continuous, parallel delegation cycle. The full
protocol is in `docs/notes/AGENT_WORKFLOW.md`.

1.  Find every mission whose dependencies are merged and whose files do
    not overlap with a running mission.
2.  Launch all of them in one message as parallel subagents.
3.  Each Haiku agent investigates, implements, tests and fixes its own
    work in an isolated git worktree, then commits and reports.
4.  While they run, Opus prepares the next missions.
5.  As each agent reports, a separate Haiku reviewer checks its branch.
6.  A Haiku integrator merges approved branches and runs the full suite.
7.  Opus updates the mission board and immediately launches whatever the
    merge unblocked, without waiting for the rest of the wave.

Concurrency targets:

-   At most 4 agents running at once, of any kind.
-   Keep all 4 slots busy whenever there is ready work.
-   One integrator at a time.
-   Performance benchmarks and local model inference run alone, because
    other work invalidates the measurements.

When fewer than four agents are running, Opus should look for more ready
work: split a mission, start tests for a defined contract, or bring
forward an independent track from Section 15.

Opus should continue directing missions until overall release criteria
pass.

## 3.3 Mission definitions

Every mission must include:

-   Mission ID.
-   Feature or component.
-   Objective.
-   Files or modules expected to be affected.
-   Dependencies.
-   Explicit acceptance criteria.
-   Required automated tests.
-   Expected deliverables.
-   Reporting requirements.

Missions should be small enough for Haiku to complete autonomously.

Split work so that it can run in parallel. For missions sharing an
interface, first run one short mission to define and merge the types, then
launch all the consumers together. Two running missions must never own the
same file.

## 3.4 Autonomy and escalation

Haiku should have substantial freedom to implement the requested
functionality.

Do not require Opus approval for every minor implementation decision.

Haiku may make decisions about:

-   Internal component design.
-   Algorithms.
-   Refactoring.
-   Error handling.
-   Test implementation.
-   Performance optimisation.
-   Small UX improvements that do not conflict with the specification.

Haiku must escalate when:

-   A fundamental architectural change appears necessary.
-   A requirement cannot be met with the selected geometry engine.
-   A major dependency or licence issue is discovered.
-   A requirement is ambiguous in a way that affects architecture or
    user-visible behaviour.
-   Repeated failures indicate a fundamental design problem.
-   A proposed change alters public interfaces or project architecture.

## 3.5 Work allocation

Target allocation:

-   Haiku: all implementation, research, testing, first-pass review and
    merging.
-   Opus: architecture, mission definitions, decisions and final
    judgement on results.

If Haiku repeatedly fails a mission, Opus diagnoses the problem and
splits or redesigns the mission. It does not take over the coding.

Track meaningful implementation missions, feature ownership and commits.
Do not manipulate the percentage by counting trivial lines of code.

Opus must be strongly biased towards delegation.

## 3.6 Claude Code configuration

The configuration is in the repository:

-   `.claude/settings.json` sets Opus as the main model, forces every
    subagent onto Haiku, and allows 4 concurrent subagents.
-   `.claude/agents/` defines the Haiku agents below.
-   `.claude/hooks/orchestrator-guard.mjs` rejects product-code edits by
    the main session, and subagents that would run on Opus.
-   `CLAUDE.md` gives the orchestrator and subagent rules.

Subagents do not spawn further subagents, so Opus keeps control of
concurrency. Preserve progress in `docs/notes/PROGRESS.md` so work can resume
in a new session. Verify from the transcripts that agents use Haiku.

  -----------------------------------------------------------------------
  Agent                   Model                   Responsibility
  ----------------------- ----------------------- -----------------------
  Main session            Opus                    Architecture and
                                                  direction

  `researcher`            Haiku                   Investigations and
                                                  comparisons

  `kernel-engineer`       Haiku                   OCCT integration and
                                                  geometry

  `solver-engineer`       Haiku                   Constraints and solver

  `parametric-engineer`   Haiku                   Feature history and
                                                  dependencies

  `frontend-engineer`     Haiku                   CAD interface

  `ai-engineer`           Haiku                   LLM providers and tools

  `vision-engineer`       Haiku                   Image-to-CAD

  `implementer`           Haiku                   Tooling and general
                                                  work

  `qa-engineer`           Haiku                   Testing and
                                                  verification

  `reviewer`              Haiku                   Independent branch
                                                  review

  `integrator`            Haiku                   Merging and full-suite
                                                  checks
  -----------------------------------------------------------------------

Run several copies of the same role when there is enough independent work,
for example three `kernel-engineer` agents on three solid features. Opus
should create additional specialised Haiku agents when useful.

## 3.7 Mandatory project documentation

Maintain:

-   `CLAUDE.md` --- overarching project instructions and agent rules.
-   `ai_native_parametric_cad_spec.md` --- this specification.
-   `docs/ARCHITECTURE.md` --- technical architecture.
-   `docs/ROADMAP.md` --- milestones and dependencies.
-   `docs/DECISIONS.md` --- architecture decision records.
-   `docs/TESTING.md` --- test strategy and commands.
-   `docs/notes/AGENT_WORKFLOW.md` --- mission delegation protocol.
-   `docs/notes/PROGRESS.md` --- completed and outstanding work.
-   `docs/KNOWN_LIMITATIONS.md` --- known issues and limitations.
-   `docs/notes/RESEARCH/` --- investigation reports and benchmark results.

Opus updates `docs/notes/PROGRESS.md` after every completed mission. Subagents do
not edit it, which avoids conflicts between parallel branches.

------------------------------------------------------------------------

# 4. Mandatory upfront design investigation --- Phase 0

**Do not begin substantial application implementation or build the full
UI before this phase is complete.** A thin runnable app shell is the
exception: it exists from the first wave so the user always has a local
build to open, and it hosts the proofs of concept.

Opus must first lead a structured investigation, delegating research and
proof-of-concept work to Haiku. The purpose is to make evidence-based
architecture decisions and avoid building the application around an
unsuitable CAD kernel or abstraction.

The investigations below are mandatory. They are mostly independent, so run
them concurrently, with one researcher per candidate or question.
`docs/notes/PROGRESS.md` contains the ready-to-launch Phase 0 waves.

## 4.1 OCCT integration options

Investigate and compare at least:

1.  **occt-wasm** --- https://github.com/andymai/occt-wasm
2.  **OpenCascade.js** --- https://ocjs.org/
3.  **brepjs** --- https://brepjs.dev/
4.  Direct OCCT compilation to WebAssembly, if existing wrappers are
    inadequate.
5.  Other actively maintained browser-compatible OCCT integrations
    discovered during research.

Do not assume these projects are interchangeable. Determine which are
wrappers, higher-level APIs, application frameworks or complementary
libraries.

For each candidate, investigate:

-   Current maintenance and release activity.
-   Licence and distribution implications.
-   Browser compatibility.
-   WebAssembly support.
-   Web Worker compatibility.
-   Geometry operations exposed.
-   B-rep topology access.
-   Face, edge and vertex identification.
-   Fillet and chamfer reliability.
-   Boolean reliability.
-   Sketch support.
-   STEP import and export.
-   STL and 3MF export options.
-   Memory ownership and disposal.
-   Worker and threading support.
-   API stability.
-   Documentation quality.
-   TypeScript integration.
-   Ability to run without a server.
-   Suitability for long-term development.

### Special investigation: brepjs

Investigate whether brepjs can materially reduce the amount of custom
CAD-engineering work.

Determine:

-   Whether it provides high-level construction operations.
-   Whether it has a feature-history or parametric document model.
-   Whether it includes a sketch constraint solver.
-   Whether it can represent editable sketches and dimensions.
-   Whether it supports dependency-driven regeneration.
-   Whether it exposes the OCCT topology needed for selection and
    persistent references.
-   Whether it supports the required browser execution model.
-   Whether it can be integrated incrementally rather than adopted as an
    all-or-nothing framework.

Do not assume that a high-level geometry API is a full parametric CAD
system. Clearly separate geometry construction, feature history,
parameter management and sketch constraint solving.

### Required output

Produce `docs/notes/RESEARCH/GEOMETRY_KERNEL_COMPARISON.md` containing:

-   Comparison table.
-   Evidence and links to primary documentation/repositories.
-   Licence assessment.
-   Performance and memory considerations.
-   Missing capabilities.
-   Integration risks.
-   Recommendation and rationale.

## 4.2 Sketch constraint solver investigation

A genuine sketch constraint solver is essential.

Investigate whether to use an existing solver or implement/adapt one.

Research candidates such as:

-   SolveSpace's constraint-solving technology.
-   FreeCAD sketcher/solver architecture and its underlying solver
    options.
-   Other maintained geometric constraint solvers.
-   A custom solver using nonlinear optimisation, if justified.

Investigate:

-   Supported geometric entities.
-   Supported constraints.
-   Degrees-of-freedom calculation.
-   Redundant constraints.
-   Inconsistent constraints.
-   Solver stability.
-   Numerical conditioning.
-   Performance on larger sketches.
-   Licensing.
-   Browser/WASM compatibility.
-   TypeScript integration.
-   Ability to expose diagnostics to the UI.

Do not create a superficial solver that only counts dimensions or
changes geometry colours.

### Required output

`docs/notes/RESEARCH/SKETCH_SOLVER_COMPARISON.md`, including a working proof
of concept where practical.

## 4.3 Parametric feature-history architecture

Investigate the best way to represent:

-   Sketches.
-   Constraints.
-   Features.
-   Bodies.
-   Parameters.
-   Expressions.
-   Dependencies.
-   Feature suppression.
-   Regeneration.
-   Failed features.
-   Undo/redo.
-   Persistent references to topology.

The system must support a genuine editable feature tree.

Investigate the topological naming problem: face and edge identifiers
can change when upstream geometry changes. Do not use raw triangle
indices or unstable transient identifiers as persistent references.

Propose a robust reference strategy, including graceful handling when a
referenced face or edge can no longer be resolved.

### Required output

`docs/notes/RESEARCH/PARAMETRIC_ARCHITECTURE.md`, with a proposed document
schema and regeneration strategy.

## 4.4 Browser performance investigation

Performance is a core requirement.

Create a small browser proof of concept using the leading
geometry-engine candidates.

Benchmark representative operations:

-   Primitive creation.
-   Sketch extrusion.
-   Revolve.
-   Boolean union.
-   Boolean subtraction.
-   Fillet.
-   Chamfer.
-   Thread/helix generation.
-   Tessellation.
-   Full regeneration of a multi-feature part.

Measure:

-   Operation latency.
-   Memory use.
-   Worker communication overhead.
-   Tessellation cost.
-   Main-thread responsiveness.
-   Model size and complexity.

Run benchmarks on the available development machine where possible, and
document the browser and hardware used.

Investigate Web Workers, transferable buffers, WASM memory management,
caching and incremental regeneration.

### Required output

`docs/notes/RESEARCH/PERFORMANCE_BENCHMARKS.md`.

Do not conclude that OCCT is too slow based on assumptions or
comparisons with a different class of geometry operation. Benchmark
equivalent workloads.

## 4.5 Rendering and topology-selection investigation

Investigate how to render OCCT geometry in Three.js while retaining
reliable selection of:

-   Faces.
-   Edges.
-   Vertices.
-   Bodies.
-   Components.

Determine how to map tessellated display geometry back to stable or
resolvable OCCT topology references.

Investigate:

-   Tessellation quality settings.
-   Edge rendering.
-   Highlighting.
-   Hover selection.
-   Picking performance.
-   Section views.
-   Adaptive display quality.
-   Regeneration of display meshes.

### Required output

`docs/notes/RESEARCH/VIEWPORT_AND_SELECTION.md` and a small working selection
prototype.

## 4.6 LLM provider abstraction investigation

The AI layer must be provider-independent.

Investigate the best common interface for:

-   llama.cpp.
-   Anthropic API.
-   OpenAI API.
-   Future providers.

The selected architecture must support:

-   Streaming text.
-   Tool calls.
-   Structured outputs.
-   Image input.
-   Model capability discovery.
-   Provider-specific errors.
-   Cancellation.
-   Conversation context.
-   Tool-call result handling.

Do not assume that all providers implement identical APIs or
tool-calling semantics.

Investigate whether a unified internal message and tool schema should be
translated into provider-specific request formats by adapters.

Keep all provider-specific logic outside the CAD domain layer.

### Required output

`docs/notes/RESEARCH/LLM_PROVIDER_ARCHITECTURE.md`, with example interfaces
and provider capability matrix.

## 4.7 llama.cpp and vision-model investigation

The initial local runtime is llama.cpp.

Investigate:

-   Server API compatibility.
-   Tool/function calling.
-   JSON-constrained output.
-   Streaming.
-   Image/multimodal support.
-   Model loading and switching.
-   Quantisation.
-   Context length.
-   Memory use.
-   Error handling.
-   Configuration options.

The user has an M2 MacBook Air with 16GB RAM, so recommend practical
model sizes and quantisations for that hardware.

Do not assume a model is vision-capable simply because it belongs to the
Qwen family. Verify the exact model architecture and llama.cpp support.

### Required output

`docs/notes/RESEARCH/LOCAL_AI_MODELS.md`.

## 4.8 Image-to-CAD feasibility investigation

Investigate the most practical architecture for turning:

-   Single photographs.
-   Multiple photographs.
-   Hand-drawn sketches.
-   Dimensioned drawings.
-   Orthographic projections.
-   Existing mesh files.

into editable parametric CAD.

Separate the pipeline into:

1.  Image understanding.
2.  Geometric interpretation.
3.  Dimension and scale extraction.
4.  Design-intent inference.
5.  CAD planning.
6.  Feature-tree generation.
7.  Geometry execution.
8.  Validation and user clarification.

Investigate which tasks can be performed by a multimodal LLM and which
require conventional computer-vision or geometry algorithms.

Do not assume a photograph can provide exact hidden dimensions or
manufacturing tolerances.

### Required output

`docs/notes/RESEARCH/IMAGE_TO_CAD_ARCHITECTURE.md`, including a practical
first-version scope.

## 4.9 Licensing and dependency audit

Review the licences of all candidate engines, wrappers, solvers,
libraries and example projects.

Pay particular attention to:

-   OCCT.
-   Sculta, if used for any component.
-   brepjs.
-   SolveSpace-derived components.
-   Three.js.
-   Any mesh-processing libraries.
-   Any image-processing or AI integration libraries.

Document obligations and implications for distributing the application,
source code and binaries.

Do not copy code from a project without understanding its licence.

### Required output

`docs/notes/RESEARCH/LICENCE_AUDIT.md`.

## 4.10 Phase 0 architecture decision review

After the investigations, Opus must produce:

`docs/ARCHITECTURE.md`

and an architecture decision record in `docs/DECISIONS.md`.

The decision must specify:

-   Geometry kernel and browser binding.
-   Constraint solver.
-   Parametric document architecture.
-   Topology-reference strategy.
-   Rendering and selection architecture.
-   Worker architecture.
-   AI provider abstraction.
-   Local inference integration.
-   Project persistence format.
-   Testing strategy.

Opus must present any material trade-offs and identify unresolved risks.

**Do not proceed into substantial feature implementation until these
decisions are documented and the core geometry and sketch-solver proof
of concepts pass.**

------------------------------------------------------------------------

# 5. Technology architecture

## 5.1 Frontend

Preferred technologies:

-   React.
-   TypeScript.
-   Vite.
-   Three.js for viewport rendering.
-   A suitable state-management solution.
-   A professional docking/panel layout system.

Keep CAD geometry logic out of React components.

Separate the application interface, modelling state, geometry engine and
AI systems.

## 5.2 Geometry engine

Primary candidate: Open CASCADE Technology (OCCT).

Select the browser integration based on Phase 0 evidence.

The chosen implementation must support the required geometry operations
and be maintainable.

Before committing, prove that the selected integration can:

1.  Load the kernel in a browser.
2.  Create primitive solids.
3.  Create a sketch and extrude it.
4.  Perform Boolean subtraction.
5.  Apply fillets and chamfers.
6.  Tessellate for Three.js rendering.
7.  Export and re-import STEP.
8.  Measure operation performance.
9.  Manage memory and worker behaviour.

## 5.3 Performance architecture

Use Web Workers for expensive geometry operations.

Requirements:

-   Never block the main UI thread with expensive modelling operations.
-   Use incremental regeneration where possible.
-   Cache intermediate results.
-   Avoid unnecessary tessellation.
-   Use adaptive viewport mesh quality.
-   Use background recomputation.
-   Cancel obsolete operations where safe.
-   Avoid rebuilding the entire model when only one parameter changes.
-   Keep rendering separate from geometry calculations.

The browser must remain interactive during expensive modelling
operations.

## 5.4 Parametric modelling layer

The geometry engine does not replace the need for a proper parametric
feature-history system.

Implement a modelling document containing:

-   Sketches.
-   Constraints.
-   Reference geometry.
-   Features.
-   Parameters.
-   Bodies.
-   Components.
-   Dependencies.
-   Suppression states.
-   Feature results.
-   Errors.
-   Design configurations.

Use a directed acyclic dependency graph.

Support regeneration after parameter changes and detect invalid
dependency cycles.

## 5.5 AI service architecture

All LLM inference must happen through an interchangeable provider
abstraction.

Do not couple the frontend or CAD engine directly to any specific AI
provider.

Example conceptual interface:

``` typescript
interface LLMProvider {
  generate(request: LLMRequest): Promise<LLMResponse>;
  stream(request: LLMRequest): AsyncIterable<LLMStreamEvent>;
  getCapabilities(): LLMCapabilities;
  getModels(): Promise<LLMModel[]>;
}
```

Support:

1.  llama.cpp.
2.  Anthropic API.
3.  OpenAI API.
4.  Future providers through adapters.

Local inference is the primary default.

### Provider requirements

-   Switch providers without changing CAD functionality.
-   Switch models without changing conversation architecture.
-   Normalise tool calls.
-   Normalise streaming responses.
-   Handle different image capabilities.
-   Handle structured JSON responses.
-   Validate provider-specific capabilities.
-   Provide clear errors when a selected model lacks a required
    capability.
-   Support cancellation and timeouts.
-   Keep credentials out of browser code.

Cloud API credentials must be protected by a local backend or secure
provider configuration.

------------------------------------------------------------------------

# 6. CAD application functionality

The application should use a conventional feature-based parametric
modelling workflow.

## 6.1 Reference geometry

Implement:

-   XY, YZ and XZ origin planes.
-   Custom planes.
-   Offset planes.
-   Angled planes.
-   Reference axes.
-   Reference points.
-   Construction lines.
-   Coordinate systems.
-   Face-based sketch planes.
-   Projected geometry.
-   Section planes.
-   Datum geometry.

## 6.2 Sketching

Implement:

-   Points.
-   Lines.
-   Polylines.
-   Rectangles.
-   Centre rectangles.
-   Circles.
-   Arcs.
-   Ellipses.
-   Splines.
-   Regular polygons.
-   Slots.
-   Rounded rectangles.
-   Sketch fillets.
-   Sketch chamfers.
-   Offsets.
-   Trimming.
-   Extending.
-   Mirroring.
-   Linear patterns.
-   Circular patterns.
-   Text geometry.
-   DXF and SVG import.

Provide snapping, alignment assistance and inference indicators.

## 6.3 Sketch constraint solver

This is a critical component.

Implement a real geometric constraint solver.

Required constraints:

-   Coincident.
-   Horizontal.
-   Vertical.
-   Parallel.
-   Perpendicular.
-   Tangent.
-   Equal.
-   Concentric.
-   Midpoint.
-   Symmetric.
-   Collinear.
-   Fixed.
-   Distance.
-   Horizontal distance.
-   Vertical distance.
-   Angle.
-   Radius.
-   Diameter.

The solver must calculate degrees of freedom.

Display:

-   Under-constrained.
-   Fully constrained.
-   Over-constrained or inconsistent.

Provide:

-   Live solver updates.
-   Visual constraint symbols.
-   Constraint editing.
-   Constraint deletion.
-   Conflict identification.
-   Redundancy detection.
-   Geometry dragging.
-   Automatic constraint suggestions.
-   Solver diagnostics.

Do not fake constraint states. A sketch is fully constrained only when
its intended degrees of freedom have been removed.

Distinguish redundant constraints from inconsistent constraints.

When a constraint fails, highlight relevant geometry and constraints and
explain the issue.

## 6.4 Solid modelling

### Basic operations

-   Extrude.
-   Extrude cut.
-   Revolve.
-   Revolve cut.
-   Sweep.
-   Sweep cut.
-   Loft.
-   Loft cut.

### Mechanical features

-   Holes.
-   Counterbores.
-   Countersinks.
-   Threaded holes.
-   External threads.
-   Internal threads.
-   Helix.
-   Coil.
-   Groove.
-   Rib.
-   Draft.
-   Shell.
-   Thicken.

### Edge and face operations

-   Fillet.
-   Chamfer.
-   Offset face.
-   Replace face.
-   Delete face with healing where possible.
-   Split face.
-   Split body.
-   Surface offset.

### Boolean operations

-   Union.
-   Subtract.
-   Intersect.

### Transformations

-   Translate.
-   Rotate.
-   Scale.
-   Mirror.
-   Linear pattern.
-   Circular pattern.
-   Path pattern.
-   Duplicate.

### Advanced operations

-   Surface loft.
-   Surface sweep.
-   Boundary surfaces.
-   Ruled surfaces.
-   Surface trim.
-   Surface extend.
-   Stitch surfaces.
-   Surface thickening.

Advanced surface functionality can be developed after the main
solid-modelling features.

## 6.5 Threads

Thread support is important for 3D printing.

Support:

-   ISO metric.
-   UNC.
-   UNF.
-   BSP.
-   NPT.
-   Custom profiles.
-   Right-hand and left-hand threads.
-   Pitch.
-   Major and minor diameter.
-   Thread depth.
-   Partial and full threads.
-   Cosmetic and physical threads.
-   Configurable clearances.

Provide sensible printable defaults without assuming all printers or
materials have identical tolerances.

## 6.6 Feature history

Every modelling operation must appear in a feature tree.

Example:

``` text
Part
├── Origin
│   ├── XY Plane
│   ├── XZ Plane
│   └── YZ Plane
├── Sketch 001
├── Extrude 001
├── Sketch 002
├── Extrude Cut 001
├── Fillet 001
└── Chamfer 001
```

Users must be able to:

-   Edit features.
-   Rename features.
-   Suppress features.
-   Delete features.
-   Reorder features where dependencies permit.
-   Inspect feature inputs.
-   Inspect feature outputs.
-   Identify failed features.
-   Roll back to an earlier feature.
-   Regenerate the model.

Feature history must be preserved when saving and reopening a project.

------------------------------------------------------------------------

# 7. Parametric system

The parameter system is one of the most important parts of the
application.

Everything that can reasonably be controlled by a parameter should be
parameterised.

## 7.1 Global parameter manager

Support:

-   Named parameters.
-   Numeric values.
-   Units.
-   Expressions.
-   Mathematical functions.
-   Parameter references.
-   Conditional expressions.
-   Minimum and maximum values.
-   Default values.
-   Feature-specific parameters.
-   Global parameters.
-   Design configurations.

Example:

``` text
handlebar_diameter = 31.8 mm
clearance = 0.2 mm
connector_internal_diameter = handlebar_diameter + clearance
wall_thickness = 4 mm
connector_external_diameter = connector_internal_diameter + (2 * wall_thickness)
```

Changing one parameter must correctly update dependent geometry.

## 7.2 Parameter dependency graph

Display dependencies between parameters and features.

Detect:

-   Circular references.
-   Missing parameters.
-   Invalid expressions.
-   Unit incompatibilities.
-   Invalid parameter ranges.
-   Downstream feature failures.

## 7.3 Parameter editing interface

Provide a dedicated parameter panel.

Users must be able to:

-   Change dimensions.
-   Edit expressions.
-   Rename parameters.
-   Inspect references.
-   Add parameters.
-   Delete unused parameters.
-   Change units.
-   See dependent features.

Provide sliders for suitable numeric parameters.

Support parameter-driven design variants.

## 7.4 Regeneration

When a parameter changes:

1.  Identify affected features.
2.  Recompute dependencies in order.
3.  Reuse unaffected cached results.
4.  Regenerate dependent geometry.
5.  Validate the result.
6.  Update the viewport.
7.  Report any failures.

Preserve the last valid model if regeneration fails.

------------------------------------------------------------------------

# 8. User interface and experience

The interface should be heavily inspired by Onshape's professional CAD
tooling, with a more modern, visually distinctive appearance inspired by
contemporary AI-first applications.

The AI assistant must be integrated into the main application, not
presented as a separate product.

## 8.1 Main layout

Use three principal areas.

### Left panel --- CAD feature workspace

Follow the familiar Onshape approach.

Provide:

-   Feature toolbar and command access.
-   Origin.
-   Reference planes.
-   Reference axes.
-   Sketches.
-   Bodies.
-   Components.
-   Feature history.
-   Expandable and collapsible trees.

The left panel should have a clear hierarchy and intuitive icons.

### Centre --- 3D viewport

The viewport should occupy the majority of the screen.

Provide:

-   Interactive model.
-   Selection.
-   Camera controls.
-   View cube.
-   Grid.
-   Origin.
-   Construction geometry.
-   Context menus.
-   Measurement tools.
-   Section views.
-   Visual feedback for modelling operations.

### Right panel --- AI and properties

Create a flexible panel with two primary modes:

1.  AI assistant.
2.  Feature properties and parameter editing.

The AI assistant should have a modern conversational interface.

It should support:

-   Multi-turn conversations.
-   Image attachments.
-   Model references.
-   Selected geometry context.
-   Tool execution status.
-   Generated feature summaries.
-   Error explanations.
-   Undo and acceptance controls.

Allow the panel to resize, collapse and expand.

## 8.2 Overall aesthetic

Aim for:

-   Modern.
-   Professional.
-   Minimal.
-   High information density.
-   Dark and light themes.
-   Subtle translucent surfaces where appropriate.
-   Excellent typography.
-   Clear visual hierarchy.
-   Consistent spacing.
-   High-quality icons.
-   Smooth but restrained animations.

Avoid making it look like a generic chatbot with a 3D viewer attached.

It must look and behave like a genuine professional CAD application.

## 8.3 Tool interaction

Support:

-   Keyboard shortcuts.
-   Context-sensitive tooltips.
-   Command search.
-   Right-click menus.
-   Selection-based commands.
-   Easy numerical entry.
-   Drag-and-drop dimensions where appropriate.
-   Escape to cancel operations.
-   Undo and redo.

All tools should have appropriate help text and tooltips.

------------------------------------------------------------------------

# 9. AI CAD assistant

The AI assistant must understand and manipulate the complete CAD
document.

## 9.1 Structured CAD tools

The LLM must use a structured tool interface.

Example tools:

``` text
get_document_summary
get_feature_tree
get_parameters
get_selected_geometry
get_sketch_constraints
create_sketch
add_sketch_geometry
add_constraint
modify_constraint
create_extrusion
create_revolve
create_hole
create_thread
create_helix
create_fillet
create_chamfer
modify_parameter
suppress_feature
regenerate_model
inspect_geometry
validate_solid
export_model
```

Implement typed schemas and validation for all tools.

Do not allow the AI to arbitrarily modify internal application state.

Every modification must pass through the modelling API.

## 9.2 Context awareness

The AI must understand:

-   Current document.
-   Current component.
-   Feature history.
-   Active sketch.
-   Selected geometry.
-   Existing parameters.
-   Constraints.
-   Geometry dimensions.
-   Feature errors.
-   Current modelling state.

It must answer questions about the existing model.

Example: "Why is my sketch still under-constrained?"

The AI should inspect the actual solver state and explain which degrees
of freedom remain.

## 9.3 Natural language modelling

Examples:

-   "Create a mounting bracket 80mm long and 40mm wide."
-   "Add four 5mm mounting holes, evenly spaced."
-   "Make the wall thickness 3mm."
-   "Add an M6 threaded hole through the centre."
-   "Increase the connector diameter but keep the wall thickness
    unchanged."

The AI must create normal CAD features and parameters.

## 9.4 Safe modification workflow

AI-generated operations should:

1.  Understand the request.
2.  Inspect the existing model.
3.  Formulate a modelling plan.
4.  Execute structured operations.
5.  Validate geometry.
6.  Report the changes.
7.  Allow the user to undo or accept modifications.

For multi-step operations, provide a clear progress indicator.

Do not silently overwrite existing features or parameters.

Maintain undo/redo history.

------------------------------------------------------------------------

# 10. Image-to-CAD and drawing-to-CAD

This is a major product capability.

The user must be able to attach images directly to the AI assistant.

Supported inputs:

-   Photographs.
-   Multiple photographs.
-   Hand-drawn sketches.
-   Engineering drawings.
-   Dimensioned blueprints.
-   Orthographic views.
-   Screenshots of existing CAD models.
-   Existing 3D models and meshes.

## 10.1 Image understanding

The AI should identify:

-   Objects.
-   Shapes.
-   Geometric features.
-   Symmetry.
-   Approximate dimensions.
-   Relationships between components.
-   Mounting locations.
-   Holes.
-   Threads.
-   Curvature.
-   Likely manufacturing constraints.

## 10.2 Reference dimensions

Support known reference measurements.

Examples:

-   User identifies a known diameter.
-   User marks two points and specifies their distance.
-   User uploads an image with a ruler or caliper.
-   User provides several reference measurements.

Use these measurements to establish scale.

Do not assume a single photograph provides accurate dimensions.

## 10.3 Geometry reconstruction

The AI should translate image understanding into a parametric modelling
plan.

It should infer:

-   Sketch profiles.
-   Extrusion directions.
-   Revolutions.
-   Feature relationships.
-   Symmetry.
-   Repeated holes.
-   Fillets and chamfers.
-   Relevant dimensions.

It should construct a feature tree rather than simply generating a mesh.

## 10.4 Uncertainty

The AI must identify uncertain measurements.

For example:

"The handlebar diameter appears to be approximately 31.8mm. Please
confirm this measurement before I create the connector."

Provide confidence indicators where technically meaningful.

Ask for missing information when it affects fit or functionality.

## 10.5 Image-to-CAD workflow

1.  User uploads images.
2.  AI analyses the images.
3.  AI identifies geometry and dimensions.
4.  AI requests missing critical measurements.
5.  AI proposes a modelling plan.
6.  AI generates sketches and features.
7.  The geometry engine executes operations.
8.  The system validates geometry.
9.  The user inspects and edits the resulting feature tree.
10. The user can change parameters and regenerate.

## 10.6 Image-capable local models

The provider abstraction must support multimodal requests.

The application should use an image-capable local model through
llama.cpp where the selected model and build support it.

Do not assume every Qwen model supports vision.

Allow users to select different models for:

-   CAD planning.
-   CAD operations.
-   Image understanding.

------------------------------------------------------------------------

# 11. Manufacturing and 3D printing

The primary target use case is 3D printing.

Mechanical engineering features should also be included where they do
not create disproportionate implementation complexity.

## 11.1 Export formats

Support:

-   STL.
-   3MF.
-   STEP.
-   GLB.
-   OBJ where practical.

Preserve units and component information where the format supports them.

Test exported geometry by re-importing it.

## 11.2 Geometry validation

Check:

-   Watertightness.
-   Manifold geometry.
-   Self-intersections.
-   Invalid solids.
-   Zero-thickness regions.
-   Non-manifold edges.
-   Unintended disconnected bodies.
-   Minimum wall thickness.
-   Small features.
-   Potentially problematic overhangs where practical.

## 11.3 Printability checks

Provide optional checks for:

-   Wall thickness.
-   Hole clearance.
-   Thread tolerances.
-   Minimum feature size.
-   Bed orientation.
-   Support requirements.
-   Part separation.
-   Interference.

Warnings must not automatically modify the user's design.

------------------------------------------------------------------------

# 12. Storage and project management

Use a local-first architecture.

The initial application should work without requiring an account or
cloud storage.

Support:

-   Browser-based local projects.
-   IndexedDB persistence.
-   Project save and load.
-   Autosave.
-   Recovery after refresh or crash.
-   Project duplication.
-   Version snapshots.
-   Exportable project files.
-   Importable project files.

The saved project must include:

-   Feature history.
-   Sketches.
-   Constraints.
-   Parameters.
-   Expressions.
-   Bodies.
-   Components.
-   Dependencies.
-   References.
-   Configuration data.

Do not save only the final mesh.

Design storage to allow optional cloud synchronisation later.

Cloud collaboration is not an initial requirement.

------------------------------------------------------------------------

# 13. Quality and testing requirements

Testing is mandatory throughout development.

Do not accept a feature because its toolbar button exists or its UI
looks convincing.

Every feature needs verifiable behaviour.

## 13.1 Unit tests

Test:

-   Parameter calculations.
-   Dependency graphs.
-   Expression evaluation.
-   Constraint solving.
-   Geometry creation.
-   Geometry validation.
-   Feature regeneration.
-   AI tool schemas.
-   Provider adapters.

## 13.2 Integration tests

Test complete workflows:

1.  Create sketch.
2.  Add geometry.
3.  Apply constraints.
4.  Fully constrain sketch.
5.  Extrude.
6.  Add holes.
7.  Add chamfers.
8.  Change parameters.
9.  Verify regeneration.
10. Export STEP and STL.
11. Re-import and validate.

## 13.3 Constraint tests

Create test cases for:

-   Fully constrained sketches.
-   Under-constrained sketches.
-   Conflicting constraints.
-   Redundant constraints.
-   Symmetry.
-   Tangency.
-   Parallel lines.
-   Concentric circles.
-   Dimensional changes.

Test actual solver results.

## 13.4 AI tests

Test:

-   Basic part creation.
-   Multi-feature part creation.
-   Parameter modification.
-   Existing model modification.
-   Error recovery.
-   Invalid tool calls.
-   Missing measurements.
-   Image attachment.
-   Provider switching.
-   Local model failure.
-   Cloud provider failure.

## 13.5 End-to-end browser tests

Use Playwright.

Verify:

-   Application starts.
-   CAD viewport loads.
-   User can create sketches.
-   User can create solids.
-   Feature history updates.
-   Parameters update geometry.
-   Constraints display correctly.
-   AI tools execute correctly.
-   Projects save and reopen.
-   Exports are generated.

## 13.6 Regression testing

Every completed mission must add relevant tests.

Previously passing tests must remain passing.

Create a single documented command to run the complete test suite.

------------------------------------------------------------------------

# 14. Performance requirements

Performance is a core engineering requirement.

Priorities:

-   Fast application startup.
-   Responsive camera interaction.
-   Fast geometry selection.
-   Non-blocking geometry operations.
-   Efficient tessellation.
-   Incremental model regeneration.
-   Low memory overhead.
-   Efficient project loading.
-   Background AI processing.

Use Web Workers for the geometry kernel.

Establish benchmarks early.

Record baseline performance on the developer's machine and browser.

Do not optimise blindly: profile actual bottlenecks.

------------------------------------------------------------------------

# 15. Implementation roadmap

Opus must follow this roadmap unless a genuine technical blocker
requires an architecture decision.

Phases define the order in which acceptance criteria must pass, not the
order in which work may start. After Phase 0, Opus should run independent
tracks concurrently against agreed contracts.

## Parallel tracks

  -----------------------------------------------------------------------
  Track                   Agent                   Can start after
  ----------------------- ----------------------- -----------------------
  Shared contracts and    `implementer`           Phase 0
  workspace setup

  Application shell and   `frontend-engineer`     Contracts
  viewport (Phase 1)

  Document engine         `parametric-engineer`   Contracts
  (Phase 2)

  Headless sketch solver  `solver-engineer`       Contracts
  (Phase 3)

  Geometry worker and     `kernel-engineer`       Contracts
  solid features
  (Phase 4)

  Provider adapters       `ai-engineer`           Contracts
  (Phase 6)

  Test harness and        `qa-engineer`           Contracts
  fixtures

  Sketch interface        `frontend-engineer`     Shell and solver
  (Phase 3)

  Feature editing         `frontend-engineer`     Shell, document engine
  interface (Phases 4--5)                         and geometry worker

  CAD tools and assistant `ai-engineer`           Document engine and
  (Phase 6)                                       provider adapters

  Image-to-CAD (Phase 7)  `vision-engineer`       CAD tools
  -----------------------------------------------------------------------

Within Phase 4, each solid feature is its own mission once extrude has
established the pattern. The same applies to constraint families, sketch
tools, provider adapters, panels and export formats.

When tracks compete for agents, favour the earliest phase that has not
passed. Do not begin a track before its contracts are merged.

## Phase 0 --- Research and architecture validation

Complete all investigations in Section 4.

Deliverables:

-   Geometry kernel comparison.
-   brepjs assessment.
-   Sketch solver comparison.
-   Parametric architecture proposal.
-   Performance benchmarks.
-   Viewport and selection prototype.
-   LLM provider architecture.
-   Local model investigation.
-   Image-to-CAD architecture.
-   Licence audit.
-   Documented architecture decisions.

**Exit criteria:** a working geometry proof of concept and a credible
constraint-solver approach. Opus approves the architecture before
substantial application implementation.

## Phase 1 --- Application foundation

Implement:

-   React and TypeScript project.
-   Main application layout.
-   CAD viewport.
-   Three.js integration.
-   Camera controls.
-   Selection system.
-   Reference planes.
-   Origin and coordinate system.
-   Left feature panel.
-   Right properties panel.
-   Dark/light themes.
-   Basic project persistence.

Acceptance: application runs locally and provides a functional
interactive CAD workspace.

## Phase 2 --- Parametric document system

Implement:

-   Document model.
-   Feature tree.
-   Parameter manager.
-   Expressions.
-   Dependency graph.
-   Feature regeneration.
-   Undo/redo.
-   Save/load.

Acceptance: a parameter change correctly regenerates dependent geometry
and survives project save/reload.

## Phase 3 --- Sketching and constraint solver

Implement:

-   Sketch editing mode.
-   Geometry tools.
-   Dimensions.
-   Constraint tools.
-   Solver integration.
-   Degrees-of-freedom calculation.
-   Under/fully/over-constrained states.
-   Conflict visualisation.

Acceptance: users can create and fully constrain real sketches.

## Phase 4 --- Core solid modelling

Implement feature families in Section 6.

Prioritise:

1.  Extrude.
2.  Revolve.
3.  Boolean operations.
4.  Fillet.
5.  Chamfer.
6.  Hole.
7.  Shell.
8.  Sweep.
9.  Loft.
10. Helix and threads.
11. Patterns.
12. Remaining operations.

Acceptance: users can build meaningful mechanical parts through editable
feature histories.

## Phase 5 --- Advanced CAD interface

Implement:

-   Context menus.
-   Command search.
-   Keyboard shortcuts.
-   Measurements.
-   Section views.
-   Feature editing.
-   Feature suppression.
-   Error diagnostics.
-   Import/export.
-   Manufacturing checks.

Acceptance: the application is usable as a standalone manual CAD tool.

## Phase 6 --- AI integration

Implement:

-   Provider abstraction.
-   llama.cpp integration.
-   Anthropic integration.
-   OpenAI integration.
-   Model configuration.
-   Streaming chat.
-   Structured tool calling.
-   Document context.
-   CAD operation tools.
-   AI-generated feature histories.
-   Validation and undo.

Acceptance: users can create and modify CAD models through natural
language using a local model.

## Phase 7 --- Image-to-CAD

Implement:

-   Image attachments.
-   Multimodal provider support.
-   Image analysis.
-   Dimension extraction.
-   Reference measurements.
-   Drawing interpretation.
-   Geometry planning.
-   Parametric reconstruction.
-   Uncertainty handling.

Acceptance: users can provide reference images and produce editable
parametric CAD models, with missing critical measurements requested
rather than invented.

## Phase 8 --- Hardening and release

Implement:

-   Full regression testing.
-   Performance optimisation.
-   Memory management.
-   Export validation.
-   Error recovery.
-   Documentation.
-   Project portability.
-   Final UX refinement.

Acceptance: all release criteria pass.

------------------------------------------------------------------------

# 16. Definition of done

The application must not be declared complete simply because the
interface has been built.

## CAD functionality

-   Real OCCT geometry operations.
-   Real constraint solving.
-   Working feature history.
-   Editable parameters.
-   Reliable regeneration.
-   Functional export.

## AI functionality

-   Interchangeable LLM providers.
-   Local llama.cpp support.
-   Structured CAD tools.
-   Natural language modelling.
-   Contextual editing.
-   Image and drawing input.
-   Editable AI-created feature trees.

## User experience

-   Professional browser-based CAD interface.
-   Onshape-inspired feature navigation.
-   Integrated AI assistant.
-   Responsive viewport.
-   Useful error messages.
-   Save and reopen functionality.

## Quality

-   Automated unit tests.
-   Integration tests.
-   Browser end-to-end tests.
-   Geometry regression tests.
-   Performance benchmarks.
-   No known critical data-loss or geometry-corruption issues.

All release acceptance tests must pass.

------------------------------------------------------------------------

# 17. Final instructions to Opus

You are responsible for delivering this product, not merely producing a
plan.

Your job is to continuously direct Haiku agents until the application is
implemented and verified.

You must bias extremely heavily towards delegation.

Haiku performs all implementation work, through many agents running
concurrently.

Do not take implementation tasks away from Haiku simply because doing
them yourself might be faster.

Instead:

1.  Define clear missions for all the work that is ready.
2.  Launch them together as concurrent Haiku agents.
3.  Give each the necessary context and acceptance criteria.
4.  Allow them to investigate, implement, test and fix autonomously.
5.  Have Haiku reviewers check the results and the integrator merge them.
6.  Judge the evidence.
7.  Launch the next missions as soon as they are unblocked.

Keep Haiku missions focused, but give it sufficient autonomy to make
sensible implementation decisions.

If a mission is too large, split it into smaller missions rather than
implementing it yourself.

Default to parallel Haiku agents. Run missions one after another only when
there is a real dependency.

Maintain the architecture and quality standards throughout.

Do not quietly remove requirements to make the project easier.

Do not claim functionality is implemented without verifiable evidence.

When a test fails, fix the underlying problem rather than weakening or
deleting the test.

When a technical limitation is discovered, investigate alternatives and
report trade-offs before changing the architecture.

Your objective is to use Opus-level reasoning to coordinate a
predominantly Haiku-implemented engineering project.

The final deliverable must be a working, tested, professional parametric
CAD application with integrated local and cloud AI capabilities.

**Begin with Phase 0**, by launching the waves in `docs/notes/PROGRESS.md`.
Research the geometry kernel options,
investigate brepjs and the constraint solver options, validate
performance, complete the proof of concepts and establish the
mission-based development workflow.

Do not stop after writing another plan. Once Phase 0 is complete and Opus has
approved the architecture, begin executing the project.
