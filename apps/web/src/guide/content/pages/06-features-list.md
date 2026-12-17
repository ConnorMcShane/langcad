---
order: 6
---
# The Features list and the Parts list

The left panel has one **Features** list. It holds everything needed to make the part, in the order it is built. Each step has an icon for its type and its name. The default planes and origin come first, in a group you can fold.

Each later step uses the steps above it. So a hole drilled in a block depends on the block, and the block depends on its sketch. If you change an early step, the steps below it rebuild.

**States**

A step shows a note only when something needs your attention:

- *Failed*: the step could not be built. The note says why. See the page on failed steps.
- *Blocked*: a step above it failed, so this one cannot build yet.
- *Suppressed*: the step is switched off and left out of the part.
- *Rebuilding*: the part is being built again after a change.

**Editing a step**

- Double-click a step to open its dialog again. The dialog opens at the top left of the view, with a tick (OK) and a cross (Cancel).
- Right-click a step, or use the menu that appears when you hover, to edit, rename, suppress, delete, or roll back to it.
- Press Ctrl+Z (Cmd+Z) to undo the last change, and Shift+Cmd+Z to redo it. Undo does not work while a feature dialog is open: press OK or Cancel first.

**Rolling back**

A thick line in the list marks where the part is built up to. Drag it up to see the part as it was after an earlier step. Drag it down again to roll forward. Steps below the line are not built until you roll forward.

**Parts**

Below the Features list, **Parts** lists the solids in the model. Each one can be shown or hidden. Extrude, Revolve, Sweep, Loft and Import make solids. Combine and Hole change the solids that already exist.

**The sample part**

On an empty part, the Sample part button in the Features list loads an example you can take apart and change.
