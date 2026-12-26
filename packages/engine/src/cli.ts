// The CAD language on the command line, so any agent with a shell can use the whole loop. HELP says what it does.
// It exits with 1 when the part did not build, and with 2 when it was asked for something it does not know.

import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname } from 'node:path';
import { languageSkill } from '@cad/document';
import { filesBeside, importLine } from './beside';
import { openCad } from './cad';
import { FILE_FORMATS, QUALITY, type FileFormat, type MeshQuality } from './files';
import { printingPage } from './print-rules';
import { DEFAULT_VIEWS, type RenderOptions, type ViewName } from './render';

const HELP = `Usage: npm run cad -- part.cad [options]

Builds the program and says what came out: errors with their lines, sizes, checks for printing.

  --export part.3mf          the parts as a file: .3mf or .stl for printing, .step for other CAD programs, .glb or .obj for pictures.
                             Several with commas: part.3mf,part.step
  --made                     with --export: only the parts to make, without bought ones such as screws and boards
  --plate 180x180x180        with --export and .3mf or .stl: lays the parts out on the plate of a printer of this size, each the way up it prints
                             best. What does not fit goes on a next plate beside it
  --quality fine             with --export: draft, normal or fine triangles
  --render part.png          a picture; with --views front,iso, --section Y=0, or --explode for the parts drawn apart
  --guide steps.html         an assembly guide, to read or print
  --drawing part.html        drawings with sizes, one A4 sheet for each part
  --json                     the report as JSON, for another program

  npm run cad -- --import part.step   the line that puts this file in a program; also .stl and .3mf. Keep the file beside the program
  npm run cad -- --skill     the guide to the language
  npm run cad -- --printing  how to design for 3D printing`;

const WITH_VALUE = ['export', 'plate', 'quality', 'render', 'views', 'section', 'guide', 'drawing', 'import'];
const WITHOUT = ['made', 'explode', 'json', 'skill', 'printing', 'help'];

const args = process.argv.slice(2);
const wrong = (text: string): never => {
  console.error(`${text}\n\n${HELP}`);
  process.exit(2);
};

const given = new Map<string, string>();
const files: string[] = [];
for (let i = 0; i < args.length; i++) {
  const arg = args[i]!;
  const name = arg.replace(/^--/, '');
  if (!arg.startsWith('--')) files.push(arg);
  else if (WITHOUT.includes(name)) given.set(name, '');
  else if (!WITH_VALUE.includes(name)) wrong(`There is no option ${arg}.`);
  else if (args[i + 1] === undefined || args[i + 1]!.startsWith('--')) wrong(`${arg} needs a value after it.`);
  else given.set(name, args[++i]!);
}

if (given.has('help')) console.log(HELP);
else if (given.has('skill')) console.log(languageSkill());
else if (given.has('printing')) process.stdout.write(printingPage(19));
else if (given.has('import')) lineFor(given.get('import')!);
else await run(files.length === 1 ? files[0]! : wrong(files.length === 0 ? 'Which program? Give the name of its file.' : 'One program at a time.'));

function lineFor(path: string): void {
  let line: string | null = null;
  try {
    line = importLine(path);
  } catch {
    wrong(`${path} cannot be read.`);
  }
  console.log(line ?? wrong(`${path}: a file to import ends in .step, .stp, .stl or .3mf.`));
  // An STL does not say what its numbers mean.
  if (/\.stl$/i.test(path)) console.error('\nAn STL file does not name its units. Change mm if the part comes out in the wrong size.');
}

async function run(file: string): Promise<void> {
  // What was asked is read before anything is built, so a slip costs nothing.
  const exports = (given.get('export') ?? '').split(',').filter(Boolean).map((path) => {
    const format = extname(path).slice(1).toLowerCase().replace(/^stp$/, 'step') as FileFormat;
    return FILE_FORMATS.includes(format) ? { path, format } : wrong(`${path}: a file ends in ${FILE_FORMATS.map((f) => `.${f}`).join(', ')}.`);
  });
  const quality = (given.get('quality') ?? 'normal') as MeshQuality;
  if (!Object.hasOwn(QUALITY, quality)) wrong(`--quality is ${Object.keys(QUALITY).join(', ')}.`);
  const sides = /^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/.exec(given.get('plate') ?? '');
  if (given.has('plate') && !sides) wrong('--plate is the width, depth and height of the printer in mm, such as 180x180x180.');
  const plate = sides ? { plate: { x: Number(sides[1]), y: Number(sides[2]), z: Number(sides[3]) } } : {};
  const cut = /^([XYZ])=(-?[\d.]+)$/.exec(given.get('section') ?? '');
  if (given.has('section') && !cut) wrong('--section is a plane, such as Y=0.');
  const view: RenderOptions = { views: (given.get('views')?.split(',') as ViewName[] | undefined) ?? DEFAULT_VIEWS, ...(cut ? { section: { axis: cut[1] as 'X', at: Number(cut[2]) } } : {}) };
  let source = '';
  try {
    source = readFileSync(file, 'utf8');
  } catch {
    wrong(`${file} cannot be read.`);
  }

  const cad = openCad({ blobs: filesBeside(dirname(file)) });
  const part = await cad.build(source);
  const json = given.has('json');
  console.log(json ? JSON.stringify(part.built.report, null, 2) : part.words());
  // With --json the output is only JSON, so what was written is said beside it.
  const say = json ? console.error : console.log;
  if (part.built.report.diagnostics.some((d) => d.code === 'BLOB_MISSING')) say('\nA file that the program imports is not beside it, or it has changed. For the file as it is now: npm run cad -- --import FILE');
  const save = (path: string | undefined, what: string, data: Uint8Array | string | null, nothing: string): void => {
    if (path === undefined) return;
    if (data !== null) writeFileSync(path, data);
    say(data === null ? `\n${nothing}` : `\n${what}: ${path}`);
  };
  const [render, guide, drawing] = [given.get('render'), given.get('guide'), given.get('drawing')];
  if (render) save(render, 'Picture', await part.picture({ ...view, apart: given.has('explode') }), 'Nothing to draw.');
  if (guide) save(guide, 'Guide', await part.guide(), 'No guide: it needs a program that builds, with two parts or more.');
  if (drawing) save(drawing, 'Drawings', part.drawings(), 'No drawing: nothing was built.');
  for (const { path, format } of exports) {
    // A file for a printer from a part that is not finished would be printed as if it were.
    const data = part.ok ? await part.file(format, { quality, made: given.has('made'), ...plate, title: basename(file, extname(file)) }) : null;
    save(path, 'File', data, part.ok ? `${path} was not written: there is no part to put in it.` : `${path} was not written: the program has errors.`);
  }
  await cad.close();
  process.exit(part.ok ? 0 : 1);
}
