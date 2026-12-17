---
order: 5
---
# Extrude

Pushes a closed sketch region out into a solid, or adds it to a solid you already have. Pick the region in the view, or from the sketch in the list.

**End condition:** *Distance* (type the length), *Through all*, or *Up to a face or plane*. Up to a face takes an extra distance beyond it.

**Direction:** *One side*, *Symmetric* (the same both ways) or *Two sides*. Reverse direction flips it.

**Operation:** *New body*, *Join* (adds to the solid it touches), *Cut* (removes from it), or *Intersect* (keeps only what overlaps it).

**Limits**

- The profile must be a closed region. An open line does not make a solid.
- *Through all* and *Up to a face* work in one direction only.
- Cut and Intersect need an existing solid to act on.
