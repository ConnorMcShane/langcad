# Interface layout

**Requested by the user on 2026-12-15, with two Onshape screenshots.** Every interface mission follows this. Copy the arrangement and the way it behaves; draw our own icons.

The request, in the user's words: "can we have the side bar on the left have the same layout, a features list that contains all features needed to recreate the part and parts underneath it and then all the tools at the top, including the sketch, and then when we go into sketch mode they all change into the sketch tools ... so all the basic shapes + dimensions and constraints".

## Frame

1. **Top bar:** product mark, project name and menu, save status, theme, help.
2. **Toolbar:** one full-width row under the top bar. It holds the tools of the current mode and nothing else. Groups are separated by thin lines. When it is too narrow, groups move into a "More" menu; nothing is cut off.
3. **Left panel**, **viewport**, **right panel** (assistant and properties).

## Toolbar, part mode

**Sketch**, Plane | Undo, Redo | Extrude, Revolve | Fillet, Chamfer, Shell | later: plane, pattern, mirror, boolean.

The tools show their icons only; the name and one sentence of help are in the tooltip (asked for by the user on 2026-12-17). In an icon, the accent colour marks what the tool adds or changes.

Only tools that work are shown. No button is a placeholder. A family with several methods is a split button: the main part uses the last method, the arrow lists all of them.

## Toolbar, sketch mode

Undo, Redo | Line, Rectangle, Circle, Arc, Polygon, Slot, Point, each a split button where it has several methods | Construction | later: fillet, trim, offset, mirror, pattern | **Dimension** | **Constraints** (split button: coincident, horizontal, vertical, parallel, perpendicular, tangent, equal, midpoint, concentric, symmetric, fix).

Entering sketch mode replaces the part tools. Finishing or cancelling brings them back.

## Starting and finishing a sketch

1. Press **Sketch** (or Shift+S). A small sketch box opens at the top left of the viewport: name, plane, Finish (tick), Cancel (cross).
2. Pick a plane or a flat face in the viewport or the features list. If one is already selected, this step is skipped.
3. The view turns to face the plane. The toolbar shows the sketch tools.
4. Finish adds the sketch to the features list as one undo step. Cancel leaves nothing behind.
5. Double-clicking a sketch in the list, or choosing Edit, opens it again in the same way.

## Left panel, top to bottom

1. **Parameters:** name on the left, value on the right, one line each, editable in place. Collapsible.
2. **Filter** field: by name or type. It shows from ten features on.
3. **Features (n):** one list with everything needed to recreate the part, in order: the default geometry (Origin, Top, Front, Right) in a collapsible group, then every sketch and feature. Each row has an icon for its type and its name. Used sketches are dimmed. A state appears only when it matters: failed, blocked, suppressed, rebuilding. Show and hide is an eye at the right end of the row: seen on hover, and always while the thing is hidden. The rollback bar is a thin line with a handle that can be dragged.
4. **Parts (n):** the resulting solids, under the features, collapsible, with show and hide.

Double-click edits. Right-click and a hover menu offer edit, rename, suppress, roll back to here and delete.

A feature dialog is a box at the top left of the viewport, beside the list, with a tick and a cross. The list stays visible, and planes, sketches and faces can be picked from it.

## Planes

Default planes are shown with thin outlines, a light fill and their name at a corner, readable from the current view. They keep a visible outline once a solid exists.

## Who decides the mode

`WorkspaceMode` in the workspace state is `{ kind: 'part' }` or `{ kind: 'sketch', sketchId, isNew }`. The toolbar, keyboard shortcuts and viewport read it. Sketch tools come from the catalogue in `apps/web/src/sketch/tools/catalog.ts`; part tools come from a catalogue of the same shape.

## Looks

`apps/web/src/styles/looks.css` holds the styles. Workshop is the default (the user's choice, 2026-12-23): it is warm, and prints the tool names on the bar. Its 3D view keeps the cool standard colours. The others are chosen with `?look=` (`app/look.ts`). A look changes tokens and a few shapes; it never moves or removes a control. Every look has a light and a dark theme.
