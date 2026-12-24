---
order: 13
---
# Exporting for printing and other programs

Export writes your part to a file that another program can open. Choose **Export…** in the project menu.

**Choose a format**

- **STL, for 3D printing**: a surface made of triangles. Most slicers take it.
- **3MF, for slicers and 3D printing software**: a newer format that carries units, the mesh and the colours of the parts. Not every slicer reads the colours.
- **GLB** and **OBJ**: for 3D viewers, games and rendering programs.
- **STEP, for other CAD programs**: keeps the true curved surfaces, so another CAD program can edit them.

**Choose what to export**

- **Part**: *All visible parts*, or one body.
- **Quality** (every format but STEP): Draft, Normal or Fine. Finer gives a smoother surface and a bigger file. The dialog shows the tolerance it will use.

**Before you press Export**

- Export waits for a rebuild that is still running. Let it finish.
- If a step has failed, the Export button offers **Export last good shape**. That writes the model before the failed step. See the page on failed steps.
- Check the part's size. The model is in millimetres.
- For a part you will print, run **Check for 3D printing** first. It finds thin walls, small holes and overhangs.

**Limits**

- STL and OBJ files do not say their units. Choose millimetres in the other program.
- The file is a normal browser download, so the browser decides where it goes.
