# Plan

The page at http://localhost:5173/dev/ is drawn from this file. The orchestrator edits it after every merge.

**Format.** Keep the headings `## Releases`, `## History` and `## Features`, and the table columns. In the Decisions table, separate options with `;` or ` / `, make the Recommendation match one of the options, and delete a decision's row once it is resolved. Status is one of:

- `live`: in the user's app now.
- `built`: works on a branch, not in the app yet.
- `building`: an agent is working on it.
- `engine`: works underneath, but has no button yet.
- `planned`: not started.

Updated: 2026-12-22 18:00

## Decisions

Decisions that need the user. The plan page shows these at the top. Resolved ones are removed.

| ID | Decision | Options | Recommendation | Asked |
|---|---|---|---|---|

## Releases

Dates after today are rough estimates from the pace so far: about 5 to 8 pieces of work a day, 4 agents at a time. They move when work pauses or a review finds something serious.

| ID | Release | What you can do | Status | From | To |
|---|---|---|---|---|---|
| R0 | Foundations | Open the app, view and select a sample part, edit its sizes, add extrude, revolve, fillet, chamfer and shell, chat with a local AI | live | 2026-12-14 | 2026-12-15 |
| R1 | Sketch in the app | Press Sketch, pick a plane, draw basic shapes, set sizes, drag, finish and extrude | live | 2026-12-16 | 2026-12-16 |
| R2 | New layout and constraints | One toolbar on top that changes in sketch mode, one Features list, Parts below, 11 constraint tools | live | 2026-12-16 | 2026-12-16 |
| R3 | Save, open and export | Save and reopen projects, recover after a crash, export STL and STEP for printing | live | 2026-12-16 | 2026-12-18 |
| R4 | Everyday sketching | Sketch on faces, trim, extend, offset, mirror, sketch fillets, missing dimension types | live | 2026-12-18 | 2026-12-20 |
| R5 | Mechanical parts | Holes, patterns, mirror, combine and split, custom planes, measuring | live | 2026-12-20 | 2026-12-23 |
| R6 | Sweeps, lofts and threads | Sweep, loft, helix, printable threads, rib, draft | live | 2026-12-18 | 2026-12-21 |
| R7 | AI CAD instruction language | Create, inspect and edit complete models through a bidirectional geometry-operation language | building | 2026-12-28 | 2027-01-02 |
| R8 | Photos and drawings to CAD | Turn a photo or drawing plus a known size into an editable part | planned | 2027-01-02 | 2027-01-09 |
| R9 | Hardening | Print checks, speed, large models, full tests, documentation, licences | planned | 2027-01-09 | 2027-01-14 |

## History

| Date | What landed |
|---|---|
| 2026-12-22 18:00 | R7 restore from IR history: an earlier model revision opens as a new project. The IR wins for depth, radius and one added circular cut; anything else is refused in words |
| 2026-12-22 16:00 | R7 revision history across saves: the project file keeps up to 20 earlier IR texts, newest first. Restoring from them needs the IR-to-model build, which is still open |
| 2026-12-22 14:00 | R9 version history: project menu lists the kept versions; each opens as a new project. The store keeps the latest autosave per session and the last replaced saved file |
| 2026-12-22 12:00 | R9: slider limits and step, and design variants with a variant bar. A slider or value edit inside a variant changes only that variant. Version history is not built yet |
| 2026-12-22 10:30 | R7 undo and redo: a saved file carries no IR text after undoing the only solid, and the 5 mm IR again after redo (regression test). Revision history across saves is not built yet |
| 2026-12-22 09:30 | Test fix: the shared camera-settle wait allows up to 30 s under parallel load (the check is unchanged) |
| 2026-12-22 01:00 | Test fix: the trim-join browser check waits up to 30 s for the rebuilt volume under parallel load (the assertion is unchanged) |
| 2026-12-22 00:20 | R7 IR-first: an applied IR change is saved straight away, so the file matches the model shown |
| 2026-12-21 23:50 | R7 third slice: the IR wins on open where it can be promoted; the change is unsaved until saved. Fixed a false warning from the model id |
| 2026-12-21 23:10 | R7 second slice: opening a project checks its stored IR text against the rebuilt model and warns when they differ. Importing a file keeps its IR text |
| 2026-12-21 22:30 | R7 first slice: project files carry the model as IR text when it is in the serializer's scope. Fixed the serializer so a fresh extrusion has an output body |
| 2026-12-21 21:10 | Live: SVG circular arcs and rounded corners import as arcs (I2 resolved). Fixed stale P8-00 and ellipse tests that expected text to be unbuilt |
| 2026-12-21 20:05 | Live: DXF and SVG import (browser-tested). R6 sweeps, lofts and threads complete. Issue I2 raised: SVG curves import as short lines |
| 2026-12-21 21:30 | Removed the per-feature AI write tools (ADR-016); fixed 8 unit tests that broke with Codex's text and spline work; decisions resolved: loop restarts on 5173 without asking, restart by hand after credits run out |
| 2026-12-21 19:10 | Loop set up: suggest, go, update the plan, push, restart the app, suggest next. Decisions panel holds issues and deviations (I, X, D) |
| 2026-12-21 18:30 | Sequential working method (no sub-agents). Per-feature AI write tools marked deprecated in favour of the IR (ADR-016, ADR-017) |
| 2026-12-20 21:50 | Live: linked Trim and Offset for copied body edges, and through-points spline drawing in sketches |
| 2026-12-20 22:06 | Live: sketch text placement, selectable and draggable anchor, Helvetiker outline rendering and profile generation |
| 2026-12-20 22:15 | Live: edit selected sketch text, height and rotation from the sketch box |
| 2026-12-20 22:25 | Built: shared AI CAD bridge validates registered tools, previews changes, confirms the current preview and uses document undo |
| 2026-12-20 22:33 | Live: assistant tool loop and read-only inspect_model, with tool support gated by model capability |
| 2026-12-20 22:41 | Live: assistant can propose a named parameter expression change, show the model preview and wait for Apply or Discard |
| 2026-12-20 22:45 | Live: assistant can propose a rectangular XY sketch and extrusion as a new body, preview it, and wait for Apply or Discard |
| 2026-12-20 22:47 | Live: assistant can also build a circular XY sketch and cylindrical extrusion with the same preview confirmation |
| 2026-12-20 22:52 | Live: assistant can cut a circular through-hole into a named body, using model sketch coordinates and explicit preview confirmation |
| 2026-12-20 22:56 | Live: assistant can revolve a closed sketch-line profile around one of its own lines, with an explicit preview confirmation |
| 2026-12-20 23:01 | Live: assistant can build a regular 3–32-sided polygon sketch and extrude it as a new body after preview confirmation |
| 2026-12-20 23:06 | Direction: shift AI CAD from a growing set of shape-specific tools to an editable, validated instruction language; keep current tools during migration |
| 2026-12-21 12:01 | Reviewed AI instruction-system design added: typed IR compiled into native features, revision-aware patches, capability discovery and staged legacy-tool migration |
| 2026-12-21 12:18 | Architecture revised: persistent bidirectional geometry-operation IR is canonical; compiler and serializer connect it to derived app model and manual UI edits |
| 2026-12-21 12:24 | User preference refined: geometry-first, kernel-facing language; AI checks draft geometry with renders and structured measurements, then can revise before confirmation |
| 2026-12-21 12:55 | Phase 0 current-state audit recorded: document persistence/history, UI and sketch edits, AI tools, preview and kernel paths mapped against canonical-IR target |
| 2026-12-21 13:04 | CAD geometry IR v1 contract drafted: typed graph, direct kernel-contract executor, reverse serialization, UI edits, migration and round-trip gates |
| 2026-12-21 14:08 | Isolated IR editor preview added: separate kernel session, viewport overlay and width edit through revision-checked graph delta; native document remains unchanged |
| 2026-12-21 16:15 | Current-model serializer added for solved line/circle/ellipse profiles, one-sided blind new-body extrusions and cuts; unsupported native feature graphs are refused explicitly |
| 2026-12-21 16:37 | IR preview edits now promote through a source-mapped, stale-revision-checked native transaction; extrusion-depth changes become named parameters and one undo step |
| 2026-12-21 16:44 | Added circular cut is now an IR graph edit with editable radius/depth, compiled preview and native sketch + cut promotion in one undo step |
| 2026-12-21 16:46 | Circular cut and radius/depth edits now survive re-serialization through native sketch constraints and extrusion feature source maps |
| 2026-12-21 17:26 | IR preview can add one circular new body or cut on the current body's source sketch plane; promotion reuses that native PlaneRef and creates a native sketch + extrude |
| 2026-12-18 19:40 | Live: copy body edges into a sketch; Everyday sketching (R4) complete except trimming and offsetting copied lines |
| 2026-12-18 19:05 | Live: automatic constraint suggestions, rounded rectangle, ellipse; Mechanical parts (R5) complete |
| 2026-12-18 15:38 | Live: thicken, draft, rib and surface; rotate about a sketch line; DXF and SVG import built |
| 2026-12-18 12:09 | Decided: the LGPL library must be replaceable at run time before release (ADR-007)
| 2026-12-18 08:38 | Decisions recorded: uniform scale, sketch entities, MIT licence, Haiku credit; rotate axis from a sketch line planned
| 2026-12-18 19:30 | Merged to main: sweep, loft, helix and threads, split and delete, import, icons-only toolbars, step-kind contract (ADR-015), move, rotate and scale with dialogs |
| 2026-12-14 21:06 | App shell and workspace |
| 2026-12-15 07:43 | Solid modelling engine |
| 2026-12-15 07:44 | 3D view, camera and selection |
| 2026-12-15 08:05 | Feature history, parameters and expressions |
| 2026-12-15 12:52 | Sketch drawing tools, on a test page |
| 2026-12-15 13:08 | AI backend with local and cloud models |
| 2026-12-15 13:18 | Sample part that rebuilds from its sizes |
| 2026-12-15 17:49 | Sketch constraint solver |
| 2026-12-15 18:16 | Assistant chat |
| 2026-12-15 18:38 | Feature list, tool dialogs and parameter table |
| 2026-12-15 19:10 | Saving engine |
| 2026-12-15 23:26 | Solver connected to the part |
| 2026-12-16 11:07 | Sketching in the app: draw, size, drag, finish and extrude |
| 2026-12-16 11:12 | This plan page |
| 2026-12-16 11:37 | Constraint tools and a clearer sketch toolbar |
| 2026-12-16 11:53 | Save, open and recover projects |
| 2026-12-16 12:23 | Export to STL and STEP |
| 2026-12-16 12:28 | Typed sizes no longer get lost |
| 2026-12-16 16:24 | New layout, click an area to extrude it, finished sketches in 3D |
| 2026-12-16 16:39 | Sketch on a face of the part, and sizes driven by names |
| 2026-12-16 17:29 | Named sizes can change while sketching, and extrudes from a face join or cut by themselves |
| 2026-12-16 17:53 | Sizes from a hole to an edge, and between parallel lines |
| 2026-12-16 18:21 | Hole button with screw sizes, and patterns in a line or around an axis |
| 2026-12-16 21:18 | Trim, extend, and rounded or cut corners in sketches |
| 2026-12-16 21:50 | Messages no longer cover the tools, and Extrude lists the current sketch first |
| 2026-12-16 22:27 | Mirror button, and quicker picking in Pattern and Hole |
| 2026-12-16 22:45 | Sizes survive rounded corners, and Trim and Fillet have their own buttons |
| 2026-12-16 23:06 | Plane button: sketch at any distance from a plane or a face |
| 2026-12-16 23:33 | Size labels can be dragged, only the hole moves when its distance changes, and two new constraints |
| 2026-12-17 00:43 | Your own planes can be clicked in the view, and cancelling a dialog brings the view back |
| 2026-12-17 02:36 | A plate keeps its size when you change a corner radius, and size lines follow a dragged label |
| 2026-12-17 03:04 | Combine: join, subtract or intersect solids |
| 2026-12-17 03:43 | Angled planes around an axis, an edge or a hole, and the plane dialog closes on the first OK |
| 2026-12-17 04:12 | Measure distances, areas, diameters and angles; 3MF export for 3D printing |
| 2026-12-17 08:26 | Measure shows its results at once, joined blocks get one clean face, and the angled plane dialog starts with an axis that fits |
| 2026-12-17 08:42 | One clean face on joined blocks taken back out: it broke some older parts |
| 2026-12-17 09:32 | A sketch with contradicting sizes no longer freezes the app, and opening a file no longer shows unsaved changes |
| 2026-12-17 13:17 | Offset and mirror in sketches, extrude up to a face, and a search for tools |
| 2026-12-17 15:08 | Patterns in sketches, dragging that keeps sizes and copies together, and one clean face on joined blocks |
| 2026-12-18 08:10 | Stored format for the remaining tools: move, rotate, scale, rib, draft, thicken and surface, ellipse, text and copied edges, DXF and SVG source, and slider steps (contract only) |

## Features

### Starting and editing sketches

| Feature | Status | Release | Note |
|---|---|---|---|
| Start a sketch from the app | live | R1 | On Top, Front and Right |
| Finish, cancel and reopen a sketch | live | R1 | |
| Drag points, lines and circles | live | R1 | |
| Undo inside a sketch | live | R1 | |
| See finished sketches in the 3D view | live | R2 | |
| Click a region to extrude it | live | R2 | |
| Sketch on a face of the solid | live | R4 | |
| Sketch planes at a distance from a plane or face | live | R5 | |
| Angled sketch planes | live | R5 | |
| Copy edges of the solid into a sketch | live | R4 | |
| Trim copied lines, keeping the source edge link | live | R4 | Trim stores a source parameter range, so it follows the linked body edge |
| Offset copied lines, keeping the source edge link | live | R4 | The offset relation follows the projected source edge as it changes |

### Sketch shapes

| Feature | Status | Release | Note |
|---|---|---|---|
| Line and closed chain | live | R1 | |
| Rectangle, by corner or centre | live | R1 | |
| Circle, by centre or three points | live | R1 | |
| Arc, three points, centre or tangent | live | R1 | |
| Polygon, slot and point | live | R1 | |
| Construction lines | live | R1 | |
| Snapping to points and alignment | live | R1 | |
| Trim and extend | live | R4 | |
| Offset | live | R4 | |
| Sketch fillet and chamfer | live | R4 | |
| Mirror in a sketch | live | R4 | |
| Patterns in a sketch | live | R4 | |
| Rounded rectangle and ellipse | live | R4 | |
| Spline | live | R4 | Smooth interpolating curve through picked sketch points |
| Text | live | R4 | Click baseline start, type a single line and press Enter; select placed text to edit its value, height and rotation |
| DXF and SVG import | live | R6 | Browser-tested at 1280 px. SVG circles, circular arcs and rounded corners stay arcs; other Bezier curves are short lines |
| Rotate axis from a line drawn in a sketch | live | R5 | |

### Dimensions and constraints

| Feature | Status | Release | Note |
|---|---|---|---|
| Length, distance, radius, diameter and angle | live | R1 | Resizes the shape |
| Named sizes in dimensions, such as width / 2 | live | R2 | |
| Point to line, and between parallel lines | live | R4 | |
| Real constraint solver | live | R0 | Used by the sample part |
| 11 constraint tools with symbols | live | R2 | Coincident, horizontal, vertical, parallel, perpendicular, tangent, equal, midpoint, concentric, symmetric, fix |
| Collinear and point on curve | live | R4 | |
| Shows what is free or fully defined | live | R1 | |
| Explains conflicting constraints | live | R0 | In plain words |
| Automatic constraint suggestions | live | R4 | |

### Solid modelling

| Feature | Status | Release | Note |
|---|---|---|---|
| Extrude and extrude cut | live | R0 | |
| Revolve and revolve cut | live | R0 | |
| Fillet, chamfer and shell | live | R0 | |
| Combine parts: union, subtract, intersect | live | R5 | |
| Hole, counterbore and countersink | live | R5 | |
| Linear and circular patterns | live | R5 | |
| Mirror a feature or the whole part | live | R5 | |
| Move, rotate and scale | live | R5 | |
| Split and delete parts | live | R5 | |
| Sweep and loft | live | R6 | |
| Helix and threads | live | R6 | ISO metric first, with printing clearance |
| Rib, draft and thicken | live | R6 | |
| Extrude up to a face | live | R5 | |
| Surface tools | live | R9 | After the solid tools |

### Features list and parameters

| Feature | Status | Release | Note |
|---|---|---|---|
| Edit, rename, suppress, delete, reorder | live | R0 | |
| Roll back to an earlier step | live | R0 | |
| Undo and redo | live | R0 | |
| Named sizes with units and formulas | live | R0 | |
| Failed steps explained, last good shape kept | live | R0 | |
| One Features list with planes, and Parts below | live | R2 | |
| Sliders, limits and design variants | built | R9 | Slider limits and step from the parameter menu; a slider drags the parameter's value. Design variants: add one, switch between Base and variants; a variant holds its own parameter values. Feature suppression per variant is not in the UI yet |

### Workspace

| Feature | Status | Release | Note |
|---|---|---|---|
| 3D view, view cube, section view | live | R0 | |
| Select faces, edges, points and parts | live | R0 | |
| Light and dark themes, keyboard shortcuts | live | R0 | |
| All tools in one top toolbar | live | R2 | Changes in sketch mode |
| Right-click menus | live | R2 | |
| Measure distances and angles | live | R5 | |
| Search for a tool | live | R5 | |

### Saving and files

| Feature | Status | Release | Note |
|---|---|---|---|
| Save, open, rename, copy and delete projects | live | R3 | |
| Autosave and crash recovery | live | R3 | |
| Project files to download and open | live | R3 | |
| STL and STEP export | live | R3 | |
| 3MF export | live | R5 | |
| STEP and STL import | live | R5 | |
| GLB and OBJ export | built | R9 | |
| Stored format for the remaining tools (P8-00) | live | R6 | Contract for the step kinds, sketch entities and DXF and SVG source (ADR-015). The step kinds it defines are live |
| Version history | built | R9 | Project menu lists the kept versions (autosaves and the last replaced saved file) with their times. Opening one makes a new project; the current project is unchanged |

### AI assistant

| Feature | Status | Release | Note |
|---|---|---|---|
| Chat with a local model | live | R0 | Can inspect the document and propose a few confirmed changes |
| Attach images to a message | live | R0 | |
| Claude and OpenAI models | live | R0 | Not yet tested with real keys |
| AI reads the part and answers questions about it | live | R7 | Calls inspect_model for feature, sketch entity and parameter summaries; local or selected cloud model receives the result |
| AI proposes parameter changes | planned | R7 | Removed 2026-12-21 with the per-feature assistant tools (ADR-016). Returns through the IR language |
| AI builds an extruded rectangle | planned | R7 | Removed 2026-12-21 (ADR-016). Returns through the IR language |
| AI builds an extruded circle | planned | R7 | Removed 2026-12-21 (ADR-016). Returns through the IR language |
| AI builds an extruded polygon | planned | R7 | Removed 2026-12-21 (ADR-016). Returns through the IR language |
| AI cuts a circular through-hole | planned | R7 | Removed 2026-12-21 (ADR-016). Returns through the IR language |
| AI revolves a sketch profile | planned | R7 | Removed 2026-12-21 (ADR-016). Returns through the IR language |
| AI CAD architecture and operation audit | built | R7 | Major current persistence, history, UI/sketch edit, AI, preview and kernel paths mapped in `architecture/AI_CAD_CURRENT_STATE_AUDIT.md`; kernel/brepjs study already exists |
| CAD geometry IR v1 contract draft | built | R7 | Graph vocabulary and example in `architecture/CAD_GEOMETRY_IR_V1_DRAFT.md`; distinct from raw OCCT API and current feature tree |
| IR → OCCT round-trip prototype | built | R7 | Isolated editor preview only. `packages/geometry-ir` drives an opt-in orange viewport preview. Existing depth/radius edits map back to native sources; one circular cut or new body can be added on the body's source sketch plane and promoted to native sketch + extrusion nodes. Apply is one undoable transaction after source/fidelity checks. Non-circular new profiles, AI, persistence and imported B-rep serialization remain planned |
| Canonical IR persistence and revision history | building | R7 | IR history: each save that changes the model keeps the IR it replaces in the project file, up to 20. Version history lists earlier model revisions; opening one applies its supported changes to the current model as a new project. Changes it cannot apply are refused in words |
| IR compiler and reverse serializer | building | R7 | OCCT compilation plus current-document serializer for solved profiles and blind extrusions/cuts. It flattens sketch constraints, maps extrusion depths to native source features, and reports unsupported graphs; broader features, imported B-rep and formal fidelity reporting remain |
| UI edits update canonical IR | planned | R7 | All manual edits, including drag/constraint/property edits, become IR transactions before recompilation |
| AI creates, inspects and edits complete models | planned | R7 | Full IR or lossless revision-bound partitions; model edits same language; no shape-specific modeling tools as primary interface |
| Geometry capability and portability registry | planned | R7 | Broad kernel-backed geometry operations with stable language semantics, backend support/limits and examples; exclude raw OCCT types and defaults |
| AI build/inspect/adjust loop | planned | R7 | Compile isolated IR draft, return diagnostics, measurements and multi-view render, allow bounded model revisions before user confirmation |
| Existing AI CAD tool bridge | built | R7 | Read-only inspection stays. The feature-specific write tools were removed 2026-12-21 (ADR-016) |
| Legacy project migration and opaque B-rep support | planned | R7 | Migrate existing native projects; retain unrecognised/imported geometry as explicit, provenance-bearing lower-level assets |
| Round-trip, edit and geometry benchmark | planned | R7 | Test IR→model→IR, model→IR, manual edits, imported STEP, ambiguous topology and parametric editability |
| Feature reconstruction, training data and fine-tuning | planned | R8 | Separate follow-on workstreams; inferred intent is labelled and these do not block the core language |
| Photo to editable part | planned | R8 | |
| Drawing to editable part | planned | R8 | |
| Asks for missing sizes instead of guessing | planned | R8 | |

### Printing and quality

| Feature | Status | Release | Note |
|---|---|---|---|
| Checks that the solid is valid and watertight | built | R9 | |
| Thin walls, small holes and overhangs | built | R9 | |
| Automatic tests on every change | live | R0 | |
| Speed tests on large parts | planned | R9 | |
| User guide | planned | R9 | |
| LGPL library can be replaced at run time | planned | R9 | Decision D5 (ADR-007) |
