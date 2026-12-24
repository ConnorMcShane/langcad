---
order: 19
---
# Designing for 3D printing

Rules of thumb for home printers with filament and a 0.4 mm nozzle. The assistant uses the same list. **Print check**, on the part bar, measures your part against several of them.

**Parts that go into each other**

- Two parts of exactly the same size do not go together. Make the hole wider than what goes in: 0.1 mm (`tight`) to press in, 0.3 (`sliding`) to move, 0.5 (`loose`) to drop in. These are across the whole hole, and are starting values of this app.
- Parts that move need 0.3 mm or more between them. (Prusa)
- No value is right for every printer and filament. Before a large part, print a small piece with the hole and the pin alone. (Prusa)
- Give the end of a pin and the mouth of a hole a small chamfer, so that they find each other. (Prusa)
- A press fit pulls the layers apart when it is too tight. Leave 1.6 mm or more of wall round it, and use glue or a screw when it must hold for good.

**Holes and pins**

- Upright holes come out a little too narrow. Where the size matters much, print the hole narrower and drill it. (Protolabs Network)
- For a screw that passes through, use the clearance size: 3.4 mm for M3, 4.5 mm for M4, 5.5 mm for M5.
- A round hole that lies on its side sags at the top. Small ones are fine. Give a large one a pointed top, like a drop, or turn the part so that the hole stands upright.
- A printed pin under 5 mm is weak. Use a screw or a metal pin, or give its foot a small fillet. (Protolabs Network)

**Walls**

- A 0.4 mm nozzle lays lines of about 0.45 mm. Make walls a whole number of lines: 0.9 mm for two, 1.35 for three, 1.8 for four. (Prusa)
- A wall thinner than one line is not printed at all. (Prusa)
- Use two lines for a cover, and three or four for a part that carries something. More wall helps more than more infill.

**Overhangs and bridges**

- A face may lean out up to 45 degrees without support. (Protolabs Network)
- Put a 45 degree chamfer or a rib under a ledge, in place of a flat underside.
- A flat ceiling between two walls prints cleanly up to about 5 mm. Longer ones sag a little. (Protolabs Network)
- Faces that lie on support come out rough. Do not put a face there that shows or that must fit. (Prusa)

**Which way up, and strength**

- Lay the largest flat face on the plate, with the open side of a box up.
- A print is weakest between its layers. Lay the part so that a pull or a bend runs along the layers: a hook or a clip lies on its side, it does not stand. (Prusa)
- A thin rod that stands breaks between two layers. Print it lying down with a narrow flat along it, or buy a metal one.
- When no way up is good, split the part in two flat halves, with pegs or screws to join them. (Prusa)
- In an assembly every part is drawn in its place, not as it is printed. The build says for each part which way up it prints best.

**On the print plate**

- The first layer spreads a little. Give edges on the plate a 45 degree chamfer of about 0.5 mm, or that edge does not fit into anything. (Protolabs Network)
- On an edge that lies on the plate use a chamfer, not a fillet: a fillet starts as a steep overhang. (Prusa)
- Sharp corners of large flat parts lift off the plate. Round the corners seen from above, and use a brim for long or tall thin parts. (Markforged)
- A long part may fit when it is turned 45 degrees, from corner to corner of the plate. The print check tries this.
- Some people turn every part 45 degrees for smoother walls. It depends on the printer, and there is no good proof for it. Try it on yours. (a printer forum)

**Screws, inserts and clips**

- For a screw that comes out again, melt a brass insert in. Its hole has a table: M3 takes 4 mm. Leave 1.6 mm of wall round it.
- Do not rely on a nut alone in a thin wall. Give it a six-sided pocket, and a washer on the other side.
- A clip bends along its length. Print it lying down, make it long and thin, and round its foot. PLA is brittle: PETG bends better.

**Where this comes from**

- Prusa: `help.prusa3d.com/article/modeling-with-3d-printing-in-mind_164135`
- Protolabs Network: `www.hubs.com/knowledge-base/how-design-parts-fdm-3d-printing/`
- Markforged: `markforged.com/blog/3d-printed-part-warping`
- a printer forum: `forum.duet3d.com/post/88939`

Rules without a name are common practice or starting values of this app. They are not measured on your printer.
