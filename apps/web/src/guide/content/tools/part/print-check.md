---
order: 25
---
# Check for 3D printing

Checks the visible parts before you print them. Nothing in the model is changed.

It looks at these things: the solid is closed and valid, the size against your printer's bed, thin walls, small holes, overhangs that may need support, and a flat bottom. Each result says what was found. Click a result to move the view to the place.

When a part prints better another way up, the check says which way and how much overhang that saves. **Check it that way** looks at the part like that. The model stays as it is: you turn the part in your slicer. A part that is too long for the plate may fit from corner to corner, and the check says by how many degrees to turn it.

Choose your printer and the filament that is in it. For a printer that is not in the list, type the size of its bed under *Sizes*, with the smallest wall and hole it can make. The app remembers them in this browser.

The assistant uses them too. It gives printed parts your filament, and it hears when a part is too large for your printer.

**Limits**

- It checks the shape, not the strength of the part.
- Your slicer has the last word on supports.
