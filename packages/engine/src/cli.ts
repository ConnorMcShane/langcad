// The CAD language on the command line, so any agent with a shell can use the whole loop:
//   npm run cad -- part.cad                         compile, build and report
//   npm run cad -- part.cad --render part.png       and draw it
//   npm run cad -- part.cad --render cut.png --views front,iso --section Y=0
//   npm run cad -- part.cad --render apart.png --explode   the parts drawn away from each other
//   npm run cad -- part.cad --guide steps.html              an assembly guide as one page, to read or print
//   npm run cad -- part.cad --drawing part.html            a drawing with sizes for each part, one A4 sheet each
//   npm run cad -- --skill                          print the language guide
//   npm run cad -- --printing                       print the user guide's page about designing for 3D printing
// It exits with 1 when the part did not build.

import { readFileSync, writeFileSync } from 'node:fs';
import { languageSkill } from '@cad/document';
import { buildProgram } from './build';
import { createHeadlessEngine } from './headless';
import { assemblyGuide } from './assembly-guide';
import { drawingsPage, drawPart } from './drawing';
import { arranged, spread } from './exploded';
import { coloursOf, looksOf, paintOf } from './looks';
import { partHints } from './parts';
import { printingPage } from './print-rules';
import { movedMeshes } from './moving';
import { formatReport } from './report';
import { renderPng, type RenderOptions, type ViewName } from './render';

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

if (args.includes('--skill')) {
  console.log(languageSkill());
} else if (args.includes('--printing')) {
  process.stdout.write(printingPage(19));
} else {
  const file = args[0];
  if (!file || file.startsWith('--')) {
    console.error('Usage: npm run cad -- part.cad [--render out.png] [--views iso,front] [--section Y=0]');
    process.exit(2);
  }
  const source = readFileSync(file, 'utf8');
  const engine = createHeadlessEngine();
  const built = await buildProgram(engine, source);
  console.log(formatReport(source, built.report));
  const out = option('render');
  if (out) {
    const section = /^([XYZ])=(-?[\d.]+)$/.exec(option('section') ?? '');
    const options: RenderOptions = { ...(option('views') ? { views: option('views')!.split(',') as ViewName[] } : {}), ...(section ? { section: { axis: section[1] as 'X', at: Number(section[2]) } } : {}) };
    const png = await renderPng(args.includes('--explode') ? movedMeshes(built.meshes, spread(arranged(built.report.fit, built.mechanism.byHand), 1)) : [...built.meshes.values()], { ...options, colours: coloursOf(built) });
    if (png) writeFileSync(out, png);
    console.log(png ? `\nPicture: ${out}` : '\nNothing to draw.');
  }
  const guide = option('guide');
  if (guide) {
    const { compiled, result, mechanism, meshes, report } = built;
    if (report.fit.length < 2 || !result) console.log('\nNo guide: it needs a program that builds, with two parts or more.');
    else {
      const shown = new Set(report.fit.map((s) => s.body));
      writeFileSync(guide, await assemblyGuide({ title: compiled.document.name, bodies: new Map([...meshes].filter(([id]) => shown.has(id))), names: new Map(report.bodies.map((b) => [b.id, b.name])), hints: partHints(compiled.document, mechanism, result.paramValues, result.sketches), parts: report.parts, drives: mechanism.drives, painted: paintOf(looksOf(compiled)), ...(mechanism.byHand ? { byHand: mechanism.byHand } : {}) }));
      console.log(`\nGuide: ${guide}`);
    }
  }
  const drawing = option('drawing');
  if (drawing) {
    const { compiled, meshes, report } = built;
    const title = compiled.document.name;
    const made = report.parts.filter((p) => p.get === 'make');
    const parts = made.length > 0 ? made.map((p) => ({ name: p.name, count: p.count, mesh: meshes.get(p.id) })) : report.bodies.filter((b) => b.visible).map((b) => ({ name: b.name, count: 1, mesh: meshes.get(b.id) }));
    const sheets = parts.flatMap(({ mesh, ...p }) => (mesh ? (drawPart({ ...p, mesh }, title) ?? []) : []));
    if (sheets.length > 0) writeFileSync(drawing, drawingsPage(title, sheets));
    console.log(sheets.length > 0 ? `\nDrawings: ${drawing}` : '\nNo drawing: nothing was built.');
  }
  await engine.dispose();
  process.exit(built.report.ok ? 0 : 1);
}
