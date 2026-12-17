---
order: 8
---
# Patterns and mirror

Patterns and mirrors copy a shape. They save you from drawing the same hole twice.

**In a sketch**

- **Linear pattern** (Shift+P): copies of points or circles in a row, in one or two directions. Click the holes, press Enter, then pick the direction: a line, or H or V. Type the count (the original counts, so 5 makes four copies) and the spacing in mm.
- **Circular pattern** (Shift+G): copies round a centre point. Click the holes, press Enter, click the centre point, then type the count and the angle in degrees. Use 360 for a full circle.
- **Mirror** (Shift+M): copies points, lines, circles and arcs across a line. Click the geometry, press Enter, then click the line to mirror about. The copies stay symmetric with their originals.

**On the part**

- **Pattern** repeats holes or extrudes. Pick *Linear pattern* (a count and a spacing along a direction) or *Circular pattern* (a count and an angle, or a full circle). Choose the features to repeat in the Features list, or click their faces in the view, or choose **Whole part**. Then choose the body the copies go on.
- **Mirror** reflects a feature or the whole part. Choose the mirror plane: an origin plane, a reference plane, or a flat face picked in the view. Then choose what to mirror and the body.

**Limits**

- A pattern needs a count of 2 or more, as a whole number.
- A circular angle must be above 0 and up to 360 degrees.
- The mirror plane must be flat. A curved face cannot be a mirror plane.
- In a sketch, the count is fixed once you press Enter. Undo the pattern to change it.
