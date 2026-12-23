---
order: 4
---
# Constraints

A constraint is a rule the sketch keeps. "This line is horizontal." "These two circles share a centre." When you drag a shape, the solver moves the rest of the sketch so the rules still hold.

Press **Constraints** in the sketch toolbar, then pick a rule from its menu. Most rules ask for picks in order: the first thing, then the second.

| Constraint | Key | What it does |
|---|---|---|
| Coincident | O | Joins two points, or a line end, into one place. |
| Point on curve | none | Puts a point on a line, a circle or an arc. |
| Horizontal | H | Makes one line horizontal. |
| Vertical | I | Makes one line vertical. |
| Parallel | K | Makes two lines parallel. |
| Perpendicular | N | Makes two lines at a right angle. |
| Collinear | B | Puts two lines on one line. |
| Tangent | U | Makes a line tangent to a circle or arc, or two circles or arcs tangent. |
| Equal | Q | Makes two lines the same length, or two circles or arcs the same radius. |
| Midpoint | M | Puts a point at the middle of a line. |
| Concentric | J | Gives two circles or arcs the same centre. |
| Symmetric | W | Makes two points symmetric about a line or a point. |
| Fix | Z | Fixes a point in place. |

**Reading the status**

The sketch says *Fully defined* when every point is fixed by a rule or a size. Until then, it shows how much is still free. A free sketch moves when you drag it, which is fine while you are still working.

**When the rules conflict**

If two sizes or rules contradict each other, the sketch says so in plain words, for example *Conflict: the dimensions contradict each other*. Undo the last rule you added, or change the size that clashes.

**Limits**

- A constraint needs the kind of thing it names. Parallel needs two lines, not a line and a circle.
- The letter keys do nothing while a text box has the focus. Click the sketch first.
