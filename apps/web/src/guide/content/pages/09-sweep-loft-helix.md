---
order: 9
---
# Sweep, loft and helix

These three make shapes that a straight extrude cannot: a tube along a path, a solid through several shapes, and a spiral.

**Sweep**

A sweep carries a closed profile along a path. Pick the profile: a closed region of a sketch. Pick the path in one of three ways:

- **Sketch curves**: the curves of one sketch, in order, from the list. A sketch row in the Features list takes all its curves.
- **Edges of a body**: click edges that join end to end. Use it for a bead or a groove round the rim of a part.
- **Helix**: a helix you made with the Helix tool.

Then choose how the profile turns along the path: **Follow the path**, **Keep upright (world Z)** or **Fixed (least twist)**. Optionally type a **Twist**.

**Loft**

A loft makes a solid through two or more profiles, in order. Each section needs a closed region of a sketch. The shape between sections is *smooth* or *ruled* (straight between them). You can add an end point.

**Helix**

A helix is a spiral curve. It makes no solid by itself. Give it a radius, or click the round edge it starts on. Then give it a pitch (the rise for one turn), and either the number of turns or a height. Choose the hand: **Right-hand** or **Left-hand**. An optional end radius makes the spiral conical. Use a helix as the path of a sweep to make a coil or a screw thread.

**Limits**

- A sweep profile must be closed, and it must sit where the path starts.
- A loft needs at least two profiles, or one profile and an end point: that makes a cone or a pyramid.
- A helix needs a turn count above 0.
- For a screw thread, use the Thread tool. See the page on threads.
