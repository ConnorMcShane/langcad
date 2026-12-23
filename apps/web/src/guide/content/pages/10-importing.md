---
order: 10
---
# Importing a file

You can bring a part from another program into your model as a body. The file types are:

- **STEP** (.step or .stp): from most CAD programs. Its size is read from the file, and the app works in millimetres.
- **STL** (.stl): a mesh, from many 3D scanners and modelling programs. STL files do not say what units they use, so the app asks you.
- **3MF** (.3mf): from slicers and 3D printing software. It declares its units in the file.

**How to import**

Press **Import** in the toolbar, or open the project menu and choose *Import a file…*, then pick the file. You can also drop a file onto the 3D view. The imported part appears in the Features list as an Import step, and as a body in Parts.

**Limits**

- The app imports these three types only. Other files are refused, and the message says which types work.
- An imported body is a fixed shape. You cannot change its sizes. Use it as the main body or a tool body for a Combine, or as the target of a Hole or a Pattern.
- Importing needs browser storage. In private browsing, or when browser storage is full, the import is refused and the message says why.
