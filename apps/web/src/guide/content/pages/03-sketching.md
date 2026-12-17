---
order: 3
---
# Sketching

A sketch is a flat drawing. Extrude, revolve, sweep and loft all start from a closed sketch shape, so sketching comes first.

**Starting a sketch**

Press **Sketch** (Shift+S). Pick a plane: **Top**, **Front** or **Right**, or a flat face of a solid. The view turns to face it. To draw at a height or an angle, use **New plane** first, then sketch on that plane.

**Finishing**

Press **Finish** (the tick) to keep the sketch. Press **Cancel** (the cross, or Esc) to throw it away. Finishing adds the sketch to the Features list as one undo step. Double-click a sketch in the list to open it again.

**Drawing**

The toolbar groups the shapes. Each group with more than one method has a small arrow that lists them.

- **Line** (L): each click ends one segment. Enter or a double-click finishes. **Closed chain** (Y) closes itself when its last line returns to the first point.
- **Rectangle** (R, or Shift+R from the centre). Type Width and Height for exact sizes. **Rounded rectangle** (Shift+B) gives all four corners one radius.
- **Circle** (C): from its centre. Type a radius for an exact size. **Three points** (Shift+C) passes through three points.
- **Arc** (A): through three points. **Centre point** (Shift+A) draws counter-clockwise from its centre. **Tangent arc** (T) continues smoothly from the end of a line.
- **Polygon** (G): a regular polygon from its centre and a vertex. Type Sides and Radius.
- **Slot** (S): a rounded slot from two end centres and a width.
- **Point** (P): single points. Type X and Y for exact coordinates.
- **Construction** (X): click geometry to switch it between construction and normal. Construction lines guide you but are not used as profiles.

Lines and points snap to other points and to alignment as you move. Drag any point, line or circle to change its shape. Undo inside a sketch works with Ctrl+Z (Cmd+Z), and it undoes one tool action at a time.

**Limits**

- A profile for extrude or revolve must be a closed region. An open line is not a profile.
- The sketch shows whether it is *Fully defined*, or how much is still free to move.
- A sketch can be on a plane or on a flat face. Curved faces are not offered.

For the next steps, see Constraints and Sizes.
