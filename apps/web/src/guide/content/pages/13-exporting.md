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

- **Part**: *Parts to print*, which leaves out the screws, boards and cables you buy and each part that has **Bought, or I have it already** ticked in Properties, *All visible parts*, or one body.
- **Lay out for printing** (STL and 3MF): turns each part the way up it prints best and puts the parts side by side on the plate of your printer. What does not fit on one plate goes on a next one beside it. It is on when the model has more than one part. Your model stays as it is. Choose your printer in **Check for 3D printing**.
- **Quality** (every format but STEP): Draft, Normal or Fine. Finer gives a smoother surface and a bigger file. The dialog shows the tolerance it will use.

**Before you press Export**

- Export waits for a rebuild that is still running. Let it finish.
- If a step has failed, the Export button offers **Export last good shape**. That writes the model before the failed step. See the page on failed steps.
- Check the part's size. The model is in millimetres.
- For a part you will print, run **Check for 3D printing** first. It finds thin walls, small holes and overhangs.

**Limits**

- The layout knows six ways to lay each part, one for each side. Look at the parts in your slicer before you print, and use its own Arrange if you print with another plate.
- STL and OBJ files do not say their units. Choose millimetres in the other program.
- The file is a normal browser download, so the browser decides where it goes.
