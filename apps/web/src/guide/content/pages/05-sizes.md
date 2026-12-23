---
order: 5
---
# Sizes and named parameters

A size is a number that drives the shape. Change it, and the shape and the part follow.

**Adding a size**

In a sketch, press **Dimension** (D). Then pick what you want to size, and type the value:

- a **line**: its length
- **two points**: the distance between them, or the horizontal or vertical distance
- a **point and a line**: the distance from the point to the line
- **two parallel lines**: the distance between them
- a **circle**: its diameter; an **arc**: its radius
- **two lines**: the angle between them

Type a length such as 20 mm, or an angle such as 45 deg. Millimetres are the default unit. Press Enter to set it, or Escape to cancel. The shape resizes at once.

You can drag a size label to move it on the screen. This does not change the size.

**Named sizes**

A name makes a size easy to change in one place. The **Parameters** panel is at the top of the left panel.

1. Press **Add a parameter**.
2. Type a name, for example `wall`, and its value, for example `2 mm`.
3. Press Enter.

Then, in any size box, type the name instead of a number. Type `2 * wall` for twice the wall, or `width / 2` for half the width. Click a value in the Parameters panel to change it, and every size that uses it updates.

A formula can use the usual operators (+, -, *, /) and brackets. A name can use letters, digits and underscores, and cannot start with a digit. It cannot be the name of a unit.

**What to watch for**

- If a size is refused with *unknown name*, the name is not in the Parameters panel. Add it, or type a number with a unit, such as 25 mm.
- Sizes that contradict each other make the sketch show a conflict. See Constraints.
- A size that makes a feature impossible, such as a wall thicker than the part, makes that step fail. See the page on failed steps.
