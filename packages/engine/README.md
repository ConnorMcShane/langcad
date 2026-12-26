# The LangCAD engine

Builds a program in LangCAD, the CAD language, into real solid parts, without an app: a report, pictures, an assembly guide, drawings, and files for 3D printing and other CAD programs. It needs Node 22 or newer.

## On the command line

```sh
cad part.cad                                  # build it, and say what came out
cad part.cad --export part.3mf --made         # a file for the printer, without the screws and boards you buy
cad part.cad --export part.3mf --made --plate 180x180x180   # the same, laid out on the plate of your printer, each part the way up it prints best
cad part.cad --render part.png                # a picture
cad part.cad --guide steps.html --drawing sheets.html
cad --skill                                   # the guide to the language, for you or for a language model
cad --help                                    # everything else
```

The report names each error with its line. The command ends with 0 when the part was built, 1 when it was not, and 2 when the request was wrong, so a script or a model can go on from it. The `examples` folder has programs to start from.

## In a program

```js
import { writeFile } from 'node:fs/promises';
import { openCad } from '@cad/engine';

const cad = openCad();
const part = await cad.build(text);
console.log(part.words());
if (part.ok) await writeFile('part.3mf', await part.file('3mf', { made: true }));
await cad.close();
```

`part.built.report` holds the same report as data. `picture()`, `guide()` and `drawings()` give the rest.

## Limits

- It builds in one thread, one program at a time.
- A program that imports a file needs `openCad({ blobs })`, which finds the file by its SHA-256. The command line looks beside the program, and `--import part.step` writes the line for a file.
- The checks for printing are rules and arithmetic, not a slicer. Look at the slicer's preview before you print.

## Licence

MIT, for the code here. It uses two libraries that stay packages of their own, so that you can replace them: `occt-wasm` (OpenCascade, LGPL-2.1 with an exception) and `@salusoft89/planegcs` (the sketch solver of FreeCAD, LGPL-2.0 or later). If you ship them in a product, read their licences. `immer` is MIT. The letter outlines for `text` are under the MgOpen licence in `LICENSE-FONT`.
