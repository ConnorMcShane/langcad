// The model's side of the design loop (ADR-019): the tools a language model gets, and what they answer. The model writes and edits
// program text; every write is compiled, built and measured, and the answer is the report and a picture. Nothing here knows which
// provider or model is asking, and nothing the model sends is ever run: a program is data that the compiler reads.
//
// A draft never touches the open model. The caller takes the last good draft when the model has finished.

import type { JsonValue, ToolDef, ToolResultPart } from '@cad/ai';
import { languageReference, languageSkill, parseProgram, PART_LIBRARY, partGroups, partsInGroup, searchParts, tidyProgram, type OwnPart } from '@cad/document';
import type { Built } from './build';
import { coloursOf } from './looks';
import { renderPng, type RenderOptions, type ViewName } from './render';
import { PRINT_TOPICS, printingRules } from './print-rules';
import { tooLarge, type Printer } from './printer';
import { recipeFor, RECIPES } from './recipes';
import { formatReport } from './report';

export interface WorkbenchOptions {
  /** With `unchecked`, only the bodies are asked for: the checks may be left out. */
  readonly build: (source: string, options?: { readonly unchecked?: boolean }) => Promise<Built>;
  /** The program of the open model, read when a task starts. */
  readonly source: () => string;
  /** Builds one task may use before it must stop. Infinity for an assistant that keeps its own count, such as Claude Code. */
  readonly maxBuilds?: number;
  /** The parts that the person saved in a library of their own. */
  readonly ownParts?: () => readonly OwnPart[];
  /** The printer of the person: the report then names the parts that are too large for it. */
  readonly printer?: () => Printer;
}

export interface ToolAnswer {
  readonly ok: boolean;
  readonly content: ToolResultPart[];
}

export interface Draft {
  readonly source: string;
  readonly ok: boolean;
}

export const MAX_BUILDS = 14;
/** The same errors this many times in a row: the model is stuck, and another try costs more than it brings. */
const STUCK_AFTER = 4;
const MAX_PICTURES = 5;
/**
 * Look-ups between two builds, for each kind of thing. The guide lists the whole language, so a part needs only a few details; a case
 * for electronics needs many bought parts, and those must not use up what is there for the language and for printing.
 */
const MAX_LOOKUPS = { part: 16, step: 12, other: 4 } as const;

const VIEW_NAMES: readonly ViewName[] = ['iso', 'back', 'below', 'front', 'right', 'left', 'top', 'bottom'];

const TOOLS: readonly ToolDef[] = [
  {
    name: 'read_model',
    description: 'The program of the current model, with its report (errors, sizes, holes, printing checks) and a picture. Read it before you change an existing part or answer a question about it.',
    inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
  {
    name: 'write_model',
    description: 'Writes the whole program of the part and builds it. Use it for a new part. The answer is the report, and a picture when something was built.',
    inputSchema: { type: 'object', properties: { program: { type: 'string', description: 'the complete program in the CAD language' } }, required: ['program'], additionalProperties: false },
  },
  {
    name: 'edit_model',
    description: 'Changes parts of the current program and builds it. Use it to fix errors and to change an existing part: everything you do not name stays as it is. To replace a whole step, with its { } block, give only its name as find. Any other find text must occur exactly once. Send only the edits that change something.',
    inputSchema: {
      type: 'object',
      properties: {
        edits: {
          type: 'array',
          items: { type: 'object', properties: { find: { type: 'string', description: 'the name of a step or param, to replace all of it; or some text that is in the program now' }, replace: { type: 'string', description: 'the text to put there; empty removes it' } }, required: ['find', 'replace'], additionalProperties: false },
        },
      },
      required: ['edits'],
      additionalProperties: false,
    },
  },
  {
    name: 'view_model',
    description: `Draws the current part again from chosen sides, or cut open. views is a comma-separated list of ${VIEW_NAMES.join(', ')}. section cuts the part, such as Y=0.`,
    inputSchema: { type: 'object', properties: { views: { type: 'string' }, section: { type: 'string' } }, required: [], additionalProperties: false },
  },
  {
    name: 'language_reference',
    description: 'The details of steps and shapes of the CAD language: what each setting does. Name the ones you need in one call, such as "loft, sweep".',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'], additionalProperties: false },
  },
  {
    name: 'find_part',
    description: 'Searches the library of bought parts: motors, bearings, controls, screens, lights, boards, sensors, power, connectors, sound, hardware. Gives the names to write in the program, the sizes, and what to cut for each. Such as "fader, raspberry pi 5". Look here before you draw a bought part or design round it.',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'one or more parts, with commas between them; the name of a group lists that group, "all" names the groups' } }, required: ['name'], additionalProperties: false },
  },
  {
    name: 'printing_guide',
    description: `How to design a part that prints well on a 3D printer. Read the topics that matter before you design a printed part that has to fit, move, hang over or carry something. Topics: ${PRINT_TOPICS.map((t) => `${t.id} (${t.title.toLowerCase()})`).join(', ')}.`,
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'one or more topics, with commas between them; "all" for everything' } }, required: ['name'], additionalProperties: false },
  },
  {
    name: 'recipe',
    description: `A short, tested program that shows how one thing is made. Read the one that is close to your part before you write it.\n${RECIPES.map((r) => `${r.name}: ${r.shows}`).join('\n')}`,
    inputSchema: { type: 'object', properties: { name: { type: 'string', enum: RECIPES.map((r) => r.name) } }, required: ['name'], additionalProperties: false },
  },
];

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** A program without its comments and spaces, to see whether anything that counts was changed. */
const code = (source: string): string => source.replace(/"[^"\n]*"|#[^\n]*|\s+/g, (m) => (m.startsWith('"') ? m : ''));
const text = (t: string): ToolResultPart => ({ type: 'text', text: t });
const refuse = (t: string): ToolAnswer => ({ ok: false, content: [text(t)] });
const field = (input: JsonValue, name: string): JsonValue | undefined => (typeof input === 'object' && input !== null && !Array.isArray(input) ? input[name] : undefined);

/** What the library has for a few words. The nearest are told in full, the others by name. */
function foundParts(asked: string, own: readonly OwnPart[]): string {
  const groups = `Groups, with how many parts each has: ${partGroups()}. Ask for a group by its name, or for a thing by the words a shop uses.`;
  if (asked === 'all') return own.length > 0 ? `The person's own parts: ${own.map((p) => p.label).join(', ')}. ${groups}` : groups;
  const group = partsInGroup(asked);
  if (group.length > 0) return `${asked}:\n${group.map((id) => `- part("${id}"): ${PART_LIBRARY[id]!.label}`).join('\n')}`;
  const found = searchParts(asked, own);
  if (found.length > 0) return [`${asked}:`, ...found.slice(0, 3).map((p) => `- ${p.call}: ${p.about}`), ...(found.length > 3 ? [`Also: ${found.slice(3, 15).map((p) => p.call).join(', ')}${found.length > 15 ? `, and ${found.length - 15} more: say more precisely what you look for` : ''}`] : [])].join('\n');
  return `The library has nothing for '${asked}'. Draw it as a plain body, with the sizes the person gave, and say in the answer which sizes to check. ${groups}`;
}

/** A part of the person's own that is named without its stored shape gets it: nobody should have to copy 64 digits. */
export function withOwnShapes(source: string, own: readonly OwnPart[]): string {
  return own.reduce((text, p) => {
    const call = `part("${p.label}"`;
    return text.includes(call) ? text.split('\n').map((line) => (line.includes(call) && !line.includes('sha256:') ? line.replace(call, () => `${call}, sha256: "${p.file.sha256}"`) : line)).join('\n') : text;
  }, source);
}

export class CadWorkbench {
  private source: string;
  private built: Built | null = null;
  private changed = false;
  private good: string | null = null;
  private builds = 0;
  /** How often each set of errors came since the last good build. Also when two wrong versions take turns. */
  private readonly seenErrors = new Map<string, number>();
  /** Every program that was built, with the number of its build. */
  private readonly seenPrograms = new Map<string, number>();
  /** What was wrong with each program that was built: its first finding, or nothing. */
  private readonly findings = new Map<string, string>();
  /** The pictures asked for since the last build. */
  private readonly pictures = new Set<string>();
  /** What was looked up since the last build. */
  private readonly lookedUp = new Set<string>();
  private repeats = 0;
  private unready: { source: string; failed: string[] } | null = null;
  private misses = 0;
  /** Builds in a row that were an older version again. */
  private circles = 0;
  private stop: string | null = null;
  private lastRefused = false;
  /** Edits of the last change that did not fit, though its other edits were made. */
  private left = 0;
  /** The last program was the good one again: nothing was built, and nothing was refused either. */
  private repeated = false;
  /** The program that the task began with: what was in it already is not the model's to explain. */
  private readonly first: string;
  private asked = false;

  constructor(private readonly options: WorkbenchOptions) {
    this.source = this.first = options.source();
  }

  /** Without `images`, the tool that only shows pictures is left out: a model that cannot see would still call it. */
  /** Without `recipes`, the fitting one is in the instructions instead of a tool to look them up. */
  static tools(options: { readonly images?: boolean; readonly recipes?: boolean } = {}): readonly ToolDef[] {
    return TOOLS.filter((t) => (options.images !== false || t.name !== 'view_model') && (options.recipes !== false || t.name !== 'recipe'));
  }

  /** The last program the model wrote, or null when it wrote none. */
  get draft(): Draft | null {
    return this.changed ? { source: this.source, ok: this.built?.report.ok ?? false } : null;
  }

  /** The program as it stands: the model's own version, or the open part when it wrote none. */
  get program(): string {
    return this.source;
  }

  /** The last program that built without errors, or null. */
  get lastGood(): string | null {
    return this.good;
  }

  /**
   * What to answer when a model wants to finish while its last build has errors or its last change was refused, or null when it may finish. The compiler and the
   * kernel decide whether a part is right, never the model.
   */
  get unfinished(): string | null {
    if (this.stop !== null) return null;
    if (this.lastRefused) return 'Your last change was refused, so the part is still as it was before it. Make the change again with edit_model. If it is not needed, answer without it, and do not say that it was made.';
    if (!this.changed || this.built === null) return null;
    if (this.built.report.ok) return this.left === 0 ? null : `${this.left === 1 ? 'One edit' : `${this.left} edits`} of your last change did not fit and ${this.left === 1 ? 'was' : 'were'} not made. Make ${this.left === 1 ? 'it' : 'them'} again with edit_model. If that is not needed, answer without it, and do not say that it was made.`;
    return `The part is not finished. Your last build has errors, so nothing was given to the user. Correct them with edit_model, and change only the lines that need it.\n\n${formatReport(this.source, this.built.report)}`;
  }

  /**
   * What to ask a model that wants to finish on a good build with something plainly left out: a motor of its own that turns nothing.
   * The report says so too, but is not always read. It is asked once in a task, because a mount for a motor is a fair thing to want.
   */
  askOnce(): string | null {
    if (this.asked || this.stop !== null || !this.changed || !this.built?.report.ok) return null;
    const idle = this.built.report.shafts.filter((x) => x.body === undefined && !new RegExp(`^\\s*${x.motor}\\s*=`, 'm').test(this.first)).map((x) => x.motor);
    if (idle.length === 0) return null;
    this.asked = true;
    return `Before you finish: ${idle.join(' and ')} ${idle.length === 1 ? 'turns' : 'turn'} nothing. If the request is for something that turns, that part is still missing: draw it now with edit_model, and join it with hinge(part, on: ${idle[0]}, ...). A person who says that they will print or make the rest wants those parts drawn. If the request is only for what holds the motor, give your answer again.`;
  }

  /** Why the task must end now, or null. The model has been told so in its last answer. */
  get stopped(): string | null {
    return this.stop;
  }

  /** The last change was not made: its text was not found, or the call could not be read. Small models then often say that it was. */
  get refused(): boolean {
    return this.lastRefused;
  }

  /** Something the model wanted to change is not in the program: all of its last change, or a part of it. */
  get incomplete(): boolean {
    return this.lastRefused || this.left > 0;
  }

  /** How often the model has just made a mistake it made before. Above 0 it needs another idea, not the likeliest one again. */
  get sameMistakes(): number {
    return Math.max(this.repeats, this.misses, this.circles);
  }

  /** The newest version that compiled and made a body, though some steps failed. Null when a version built completely. */
  get partial(): { readonly source: string; readonly failed: readonly string[] } | null {
    return this.good === null ? this.unready : null;
  }

  get buildCount(): number {
    return this.builds;
  }

  async run(name: string, input: JsonValue, images: boolean): Promise<ToolAnswer> {
    const before = this.builds;
    if (name === 'write_model' || name === 'edit_model') this.left = 0;
    const answer = await this.answer(name, input, images);
    if (name === 'write_model' || name === 'edit_model') this.lastRefused = this.builds === before && !this.repeated;
    return answer;
  }

  private async answer(name: string, input: JsonValue, images: boolean): Promise<ToolAnswer> {
    switch (name) {
      case 'read_model': {
        if (this.source.trim() === '') return { ok: true, content: [text('The model is empty.')] };
        this.built ??= await this.options.build(this.source);
        const lines = this.source.trimEnd().split('\n');
        return { ok: true, content: [text(`PROGRAM (${lines.length} lines)\n${this.source.trimEnd()}\n\n${formatReport(this.source, this.built.report)}${this.large(this.built)}`), ...(await this.picture(this.built, images))] };
      }
      case 'write_model': {
        const program = field(input, 'program');
        if (typeof program !== 'string' || program.trim() === '') return refuse('write_model needs the whole program as text.');
        this.repeated = this.built?.report.ok === true && unfence(program).trim() === this.source.trim();
        if (this.repeated) return this.missed(`This is the same program as before, so nothing was built. It has no errors. If something still differs from the request, change that line; if not, finish with a short answer.\n\nThe program now:\n${this.source.trimEnd()}`);
        return this.build(unfence(program), images);
      }
      case 'edit_model': {
        this.repeated = false;
        const edits = field(input, 'edits');
        if (!Array.isArray(edits) || edits.length === 0) return refuse('edit_model needs one or more edits, each with find and replace.');
        let next = this.source;
        const missed: string[] = [];
        let changed = 0;
        for (const [i, e] of edits.entries()) {
          const find = field(e, 'find');
          const replace = field(e, 'replace');
          if (typeof find !== 'string' || typeof replace !== 'string' || find === '') return refuse(`Edit ${i + 1} needs find and replace. Nothing was changed.`);
          if (find === replace) continue;
          const places = placesOf(next, find, replace);
          const count = places.length;
          if (count !== 1) {
            missed.push(`Edit ${i + 1}: the text to find ${count === 0 ? 'is not in the program' : `occurs ${count} times, on lines ${places.map(([at]) => next.slice(0, at).split('\n').length).join(', ')}; give the name of the step as find, or add the text around it`}.`);
            continue;
          }
          changed++;
          const [from, to] = places[0]!;
          next = next.slice(0, from) + replace + next.slice(to);
        }
        if (missed.length > 0 && changed === 0) return this.missed(`${missed.join('\n')} Nothing was changed. To replace a whole step, give only its name as find.\n\nThe program now:\n${this.source.trimEnd()}`);
        if (next === this.source) return this.missed(`These edits change nothing: find and replace are the same.${this.built && !this.built.report.ok ? ` The errors are still there. ${formatReport(this.source, { ...this.built.report, bodies: [], print: [], places: [], expected: { met: 0, of: 0 } })}` : ''}\n\nThe program now:\n${this.source.trimEnd()}`);
        // Only comments or line breaks: the part is the same, and building it again would tell nothing.
        if (this.built?.report.ok && code(next) === code(this.source)) {
          this.source = next;
          this.good = next;
          this.repeated = true;
          return this.missed('This changes only comments or spaces, so the part is the same as before, and nothing was built. It has no errors. If something still differs from the request, change that size or step; if not, finish with a short answer.');
        }
        // The edits that fit are made. One wrong line must not cost the others.
        const answer = await this.build(next, images, true);
        this.left = missed.length;
        const long = missed.length === 0 && edits.some((e) => String(field(e, 'find')).split('\n').length > 2);
        const before = missed.length > 0 ? `${missed.join('\n')} The other edits were made.\n` : long ? 'To replace a whole step, find needs only its name. That is shorter.\n' : '';
        return before === '' ? answer : { ...answer, content: [text(before), ...answer.content] };
      }
      case 'view_model': {
        if (!images) return refuse('This model cannot read pictures. Use the sizes in the report.');
        const options: { views?: ViewName[]; section?: NonNullable<RenderOptions['section']> } = {};
        const views = field(input, 'views');
        if (typeof views === 'string' && views.trim() !== '') {
          const list = views.split(',').map((v) => v.trim().toLowerCase());
          const bad = list.find((v) => !VIEW_NAMES.includes(v as ViewName));
          if (bad !== undefined) return refuse(`There is no view '${bad}'. Views: ${VIEW_NAMES.join(', ')}.`);
          options.views = list as ViewName[];
        }
        const section = field(input, 'section');
        if (typeof section === 'string' && section.trim() !== '') {
          const m = /^([XYZ])\s*=\s*(-?[\d.]+)(\s*mm)?$/i.exec(section.trim());
          if (!m) return refuse('section is an axis and a place, such as Y=0.');
          options.section = { axis: m[1]!.toUpperCase() as 'X', at: Number(m[2]) };
        }
        this.built ??= await this.options.build(this.source);
        const asked = JSON.stringify(options);
        if (this.pictures.has(asked) || this.pictures.size >= MAX_PICTURES) {
          this.misses++;
          if (this.misses >= STUCK_AFTER) this.stop = 'it looked at the same part again and again';
          return refuse(`${this.pictures.has(asked) ? 'You have seen this picture' : `You have seen ${MAX_PICTURES} pictures of this part`}, and nothing has changed since. The sizes in the report are exact: go by them. Correct a step that differs from the request, or finish with a short answer.`);
        }
        this.pictures.add(asked);
        const picture = await this.picture(this.built, true, options);
        return picture.length > 0 ? { ok: true, content: picture } : refuse('There is no body to draw.');
      }
      case 'language_reference': {
        const asked = field(input, 'name');
        const names = typeof asked === 'string' ? [...new Set(asked.split(/[\s,]+/).filter((n) => n !== ''))] : [];
        if (names.length === 0) return this.lookUp('step', ['?'], () => 'Name the steps or shapes you want to read about, such as "loft, sweep". The guide lists them all.');
        return this.lookUp('step', names, (fresh) => fresh.map((only) => languageReference({ only })).join('\n\n'));
      }
      case 'find_part': {
        const asked = field(input, 'name');
        const names = typeof asked === 'string' ? [...new Set(asked.toLowerCase().split(/[,;\n]+/).map((x) => x.trim()).filter((x) => x !== ''))] : [];
        return this.lookUp('part', names.length === 0 ? ['all'] : names, (fresh) => fresh.map((x) => foundParts(x, this.options.ownParts?.() ?? [])).join('\n\n'));
      }
      case 'printing_guide': {
        const asked = field(input, 'name');
        const names = typeof asked === 'string' ? PRINT_TOPICS.map((t) => t.id).filter((id) => asked.toLowerCase().split(/[\s,;]+/).includes(id)) : [];
        return this.lookUp('other', [`printing ${names.length === 0 ? 'all' : names.join(' ')}`], () => printingRules(names));
      }
      case 'recipe': {
        const r = RECIPES.find((x) => x.name === field(input, 'name'));
        if (!r) return refuse(`There is no such recipe. Recipes: ${RECIPES.map((x) => x.name).join(', ')}.`);
        return this.lookUp('other', [`recipe ${r.name}`], () => `${r.shows}\n\n${r.program}\n\nThis shows the way. Take the sizes, places and names from the request, not from here.`);
      }
      default:
        return refuse(`There is no tool '${name}'. Tools: ${TOOLS.map((t) => t.name).join(', ')}.`);
    }
  }

  /** To read the same again, or to read on and on, brings the part no further. */
  private lookUp(kind: keyof typeof MAX_LOOKUPS, names: readonly string[], read: (fresh: readonly string[]) => string): ToolAnswer {
    const known = (n: string): boolean => this.lookedUp.has(`${kind} ${n}`);
    const room = MAX_LOOKUPS[kind] - [...this.lookedUp].filter((x) => x.startsWith(`${kind} `)).length;
    const unread = names.filter((n) => !known(n));
    const fresh = unread.slice(0, room);
    if (fresh.length > 0) {
      for (const n of fresh) this.lookedUp.add(`${kind} ${n}`);
      const left = unread.slice(room);
      return { ok: true, content: [text(`${read(fresh)}${left.length > 0 ? `\n\nLeft out, as this was much at once: ${left.join(', ')}. Ask for these after the next build, if you still need them.` : ''}`)] };
    }
    this.misses++;
    if (this.misses >= STUCK_AFTER) this.stop = 'it kept looking things up and did not go on with the part';
    const why = names.every(known) ? 'You have read this already. It is above.' : 'You have looked up enough for now.';
    return refuse(`${why} ${this.source.trim() === '' ? 'Write the part now with write_model' : 'Go on with the part, with write_model or edit_model'}. If a setting is wrong, the build says what to write.`);
  }

  /** Edits that change nothing, again and again, are a dead end too. */
  private missed(why: string): ToolAnswer {
    this.misses++;
    // A small model sends the same edit again. It gets out of that by writing the program anew.
    if (this.misses === 2) return refuse(`${why}\n\nThis is the second time that nothing changed. Do not send the same again: write the whole corrected program with write_model.`);
    if (this.misses < STUCK_AFTER) return refuse(why);
    this.stop = 'its edits changed nothing several times';
    return refuse(`${why}\n\nThis happened several times. Stop here, and tell the user what works and what does not.`);
  }

  /** `show` repeats the program in the answer: after an edit its whole text is nowhere else in the conversation. */
  private async build(written: string, images: boolean, show = false): Promise<ToolAnswer> {
    // From a clean part back to a version that had a finding: a small model does this, and hands over the worse of the two.
    const { source, renamed, says } = tidyProgram(withOwnShapes(written, this.options.ownParts?.() ?? []));
    const back = this.findings.get(code(source));
    if (back !== undefined && this.built?.report.ok && this.built.report.diagnostics.length === 0) {
      this.misses++;
      this.repeated = true;
      if (this.misses >= STUCK_AFTER) this.stop = 'it went back to an earlier version again and again';
      return refuse(`This goes back to build ${this.seenPrograms.get(code(source))}, which had this finding: ${back}. The part as it is now has none, so it was kept and nothing was changed. If it meets the request, finish with a short answer. If something else differs, change only that.\n\nThe program now:\n${this.source.trimEnd()}`);
    }
    const limit = this.options.maxBuilds ?? MAX_BUILDS;
    if (this.builds >= limit) return refuse(`This task has used its ${limit} builds. Stop, and tell the user what works and what is still open.`);
    this.builds++;
    this.misses = 0;
    this.pictures.clear();
    this.lookedUp.clear();
    const names = renamed.map((r) => `The name '${r.from}' was given twice, so that step is now called ${r.to}. ${r.param ? `'${r.from}' is the param` : `The body is still '${r.from}'`}. `).join('') + (says.length > 0 ? `Put right in your program before the build: ${says.join('; ')}.\n` : '');
    this.source = source;
    this.changed = true;
    this.built = null;
    const built = await this.options.build(source);
    this.built = built;
    if (built.report.ok) this.good = source;
    else {
      const open = built.report.steps.filter((s) => s.state !== 'ok' && s.state !== 'suppressed').map((s) => s.id);
      const compiled = !built.report.steps.some((s) => s.state === 'notCompiled') && built.report.steps.some((s) => s.state === 'error' || s.state === 'referenceIssue');
      if (compiled && built.report.bodies.length > 0) this.unready = { source, failed: open };
    }
    const errors = built.report.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.code} ${d.message}`).join('\n');
    if (errors === '') this.seenErrors.clear();
    this.repeats = errors === '' ? 0 : (this.seenErrors.get(errors) ?? 0);
    if (errors !== '') this.seenErrors.set(errors, this.repeats + 1);
    const twin = this.seenPrograms.get(code(source));
    this.seenPrograms.set(code(source), this.builds);
    const finding = built.report.diagnostics[0];
    if (finding) this.findings.set(code(source), `${finding.code}, ${finding.message}`);
    this.circles = errors === '' && twin !== undefined ? this.circles + 1 : 0;
    const split = built.report.ok ? await this.whatSplit(source, built) : '';
    let end = '';
    if (this.repeats + 1 >= STUCK_AFTER) {
      this.stop = 'the same errors came back several times';
      end = '\n\nThe same errors came back several times. Stop here, and tell the user what works and what does not.';
    } else if (this.repeats > 0) end = `\n\n${twin === undefined ? 'These are the same errors as before.' : `This is exactly the program of build ${twin} again, with the same errors. To go back and forth between two versions does not help.`} Try another way to make this feature. If a sketch lies on a face, look in the list of flat faces for the one that looks the right way, and use that.`;
    else if (this.builds >= limit) {
      this.stop = 'it used all its builds';
      end = '\n\nThis was the last build of this task. Tell the user what works and what is still open.';
    } else if (!built.report.ok) end = `\n\n${wholeSize(built.report.bodies)}${built.report.parts.length > 1 ? '' : offGround(built.report.bodies)}Correct these lines with edit_model. Leave the rest of the program as it is.`;
    else if (twin !== undefined) end = `\n\nThis is exactly the program of build ${twin} again, so nothing got better. ${split}Read the sizes above anew. Write the whole program again with write_model, with another way to make the step that is wrong; or finish, if nothing differs from the request.`;
    else if (split !== '') end = `\n\n${split}`;
    else if (built.report.diagnostics.length > 0) end = '\n\nIt built, with warnings. Settle them first, then compare the part with every point of the request.';
    else end = `\n\n${wholeSize(built.report.bodies)}${built.report.parts.length > 1 ? '' : offGround(built.report.bodies)}${nothingMoves(built)}Compare this with every point of the request, first the whole size, then each hole and its place. Fix what differs; when nothing does, finish with a short answer.`;
    return { ok: built.report.ok, content: [text(`${names}Build ${this.builds}${Number.isFinite(limit) ? ` of ${limit}` : ''}. ${formatReport(source, built.report)}${this.large(built)}${show ? `\n\nTHE PROGRAM NOW\n${source.trimEnd()}` : ''}${end}`), ...(await this.picture(built, images))] };
  }

  private large(built: Built): string {
    const printer = this.options.printer?.();
    const says = printer && built.report.ok ? tooLarge(built, printer) : '';
    return says && `\n\n${says}`;
  }

  /** Which step made one body fall into pieces, or nothing. A cut that goes right through is the usual cause, and hard to see in numbers. */
  private async whatSplit(source: string, built: Built): Promise<string> {
    const body = built.report.bodies.find((b) => b.visible && (b.solids ?? 1) > 1);
    if (!body) return '';
    const { statements } = parseProgram(source);
    const inPieces = async (count: number): Promise<boolean> => ((await this.options.build(source.slice(0, statements[count - 1]!.span.end), { unchecked: true })).report.bodies.find((b) => b.id === body.id)?.solids ?? 1) > 1;
    let [whole, pieces] = [0, statements.length];
    while (pieces - whole > 1) {
      const middle = (whole + pieces) >> 1;
      if (await inPieces(middle)) pieces = middle;
      else whole = middle;
    }
    const step = statements[pieces - 1]?.name?.name;
    return `'${body.id}' is in ${body.solids} separate pieces that do not touch${step ? `, since the step '${step}'. A cut there goes right through the body, or a joined shape does not reach it. Make that step smaller, or put it in another place` : ''}. A part must be one piece, unless the request says otherwise. `;
  }

  private async picture(built: Built, images: boolean, options: RenderOptions = {}): Promise<ToolResultPart[]> {
    if (!images || built.meshes.size === 0) return [];
    const png = await renderPng([...built.meshes.values()], { ...options, colours: coloursOf(built), names: built.report.bodies.filter((b) => b.visible).flatMap((b) => b.flat) });
    return png ? [{ type: 'image', source: { kind: 'base64', mediaType: 'image/png', data: toBase64(png) } }] : [];
  }
}

/**
 * The program in a plain reply, for a model that writes it down instead of calling write_model, or null. It takes the last fenced
 * block, or the last tool input written out as JSON, that names a model on its first line of code.
 */
export function programInText(reply: string): string | null {
  const isProgram = (s: string): boolean => /^\s*(#[^\n]*\n\s*)*model\(/.test(s);
  const found: string[] = [];
  for (const m of reply.matchAll(/```[^\n]*\n([\s\S]*?)```/g)) if (isProgram(m[1]!)) found.push(m[1]!);
  for (const m of reply.matchAll(/"program"\s*:\s*("(?:[^"\\]|\\[\s\S])*")/g)) {
    try {
      const program = JSON.parse(m[1]!) as string;
      if (isProgram(program)) found.push(program);
    } catch {
      // Not readable as JSON: not a program we can trust to be whole.
    }
  }
  return found.at(-1) ?? null;
}

/** For parts made to go together without one joint: a model says that a wheel turns, and forgets to write it down. */
function nothingMoves({ report, compiled }: Built): string {
  const made = report.parts.filter((p) => p.get === 'make').reduce((n, p) => n + p.count, 0);
  return made > 1 && compiled.joints.length === 0 ? 'Nothing moves in this program yet. If the request has a part that turns, opens or slides, such as a wheel, a lid or a drawer, add its hinge(...) or slider(...) now: only then does the build check it, and can the person move it. ' : '';
}

/**
 * What an edit replaces. A bare name means the whole step or param of that name. So does the first line of a block when the new text
 * brings the whole block: the old one would stay behind otherwise.
 */
/** Said at the end, where the model decides whether it is done: a line in the middle of the report is passed over. */
function offGround(bodies: Built['report']['bodies']): string {
  const shown = bodies.filter((b) => b.visible);
  const low = Number(Math.min(...shown.map((b) => b.min[2])).toFixed(2));
  if (shown.length === 0 || low === 0) return '';
  const lowest = shown.flatMap((b) => b.flat).find((f) => f.looks === '-Z' && Math.abs(f.at - low) < 0.01)?.name.match(/^[A-Za-z_]\w*/)?.[0];
  return `Its lowest point is ${Math.abs(low)} mm ${low < 0 ? 'BELOW' : 'above'} the ground (z = ${low}): if it must stand on the ground, ${lowest ? `the step '${lowest}' is in the wrong place: that is its lowest face. Move its sketch ${low < 0 ? 'up' : 'down'} by ${Math.abs(low)} mm` : 'a step is in the wrong place'}. `;
}

/** The size of all visible bodies together: the first number to compare with a request, and the one a small model forgets. */
function wholeSize(bodies: Built['report']['bodies']): string {
  const shown = bodies.filter((b) => b.visible);
  if (shown.length === 0) return '';
  const [x, y, z] = [0, 1, 2].map((k) => Number((Math.max(...shown.map((b) => b.max[k]!)) - Math.min(...shown.map((b) => b.min[k]!))).toFixed(2)));
  return `The whole part is ${x} wide (X), ${y} deep (Y) and ${z} high (Z). `;
}

function placesOf(program: string, find: string, replace: string): [number, number][] {
  const { statements } = parseProgram(program);
  const named = statements.find((s) => s.name?.name === find.trim());
  if (named) return [[named.span.start, named.span.end]];
  const found = occurrences(program, find);
  const [from, to] = found[0] ?? [0, 0];
  if (found.length !== 1) return found;
  const start = from + find.length - find.trimStart().length;
  const block = statements.find((s) => s.span.start === start && s.value.t === 'call' && s.span.end > to && /^\s*\{?\s*$/.test(program.slice(to, program.indexOf('\n', to))));
  const fresh = parseProgram(replace).statements;
  return block?.name && fresh.length === 1 && fresh[0]!.name?.name === block.name.name && /\}\s*$/.test(replace) ? [[from, block.span.end]] : found;
}

/** Where a text stands in the program. When it is nowhere exactly, differences in spaces and line ends are allowed. */
function occurrences(program: string, find: string): [number, number][] {
  const out: [number, number][] = [];
  for (let i = program.indexOf(find); i >= 0; i = program.indexOf(find, i + find.length)) out.push([i, i + find.length]);
  // 'h1 = ...' also stands inside 'vh1 = ...'. Whole words come first.
  const word = (c: string | undefined): boolean => c !== undefined && /\w/.test(c);
  const whole = out.filter(([from, to]) => !(word(find[0]) && word(program[from - 1])) && !(word(find.at(-1)) && word(program[to])));
  if (whole.length > 0) return whole;
  if (out.length > 0) return out;
  const words = find.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (words.join('') === '') return out;
  for (const m of program.matchAll(new RegExp(words.join('\\s+'), 'g'))) out.push([m.index, m.index + m[0].length]);
  return out;
}

/** A program sent inside a markdown fence is still the program. */
function unfence(program: string): string {
  const m = /^\s*```[^\n]*\n([\s\S]*?)\n?```\s*$/.exec(program);
  return `${(m ? m[1]! : program).trimEnd()}\n`;
}

/**
 * What a model is told before it designs. It is the same for every model: a short guide, with the details in language_reference. With
 * `request`, the one recipe that the request asks for is in it. Without, the model may look recipes up.
 */
export function designInstructions(options: { readonly request?: string } = {}): string {
  const recipe = options.request === undefined ? undefined : recipeFor(options.request);
  return `You design and change CAD parts for the user, by writing programs in the CAD language below. Use the tools: write_model for a new part, read_model and then edit_model for an existing one. Every write is built and measured at once.

- Decide the shape first, in your head: the overall box, the plane of the main outline, and its corner points. Then write the program once.
${options.request === undefined ? '- When the part needs something that a recipe shows, such as a thread, gear teeth, a bent tube or a clip, read that recipe first. Most parts need none.\n' : ''}- Build before you answer. Never say a part is made or changed unless the last build had no errors.
- When a picture or drawing comes with the request, read every dimension on it first, and compare the built part with it view by view. Pictures of your part name its flat faces, in capitals.
- Model only the part that was asked for, never the thing it holds.
- When a size is missing, choose a sensible one, make it a param, and say so. Ask only when a wrong guess would make the part useless.
- For a question that needs no change, answer it, with read_model when it is about the current part.
- End with a few plain sentences: what the part is, its main params, and what you could not confirm. Do not repeat the program.

${languageSkill({ brief: true })}${recipe ? `\n## One thing your part may need\n\n${recipe.shows} Take the sizes, places and names from the request, not from here.\n\n\`\`\`\n${recipe.program.trim()}\n\`\`\`\n` : ''}`;
}

/** The first line of a build, and its first error: enough to know what was tried. */
function outcomeOf(m: { readonly content: readonly unknown[] }): string[] {
  return (m.content as { content?: ToolResultPart[] }[]).flatMap((p) => {
    const answer = (p.content ?? []).flatMap((x) => (x.type === 'text' ? [x.text] : [])).join('\n');
    const build = /^Build \d+/m.exec(answer);
    if (!build) return [];
    const said = answer.slice(build.index).split('\n', 1)[0]!.replace(/ of \d+/, '');
    const error = /^error .*$/m.exec(answer)?.[0].slice(0, 200);
    return [error ? `${said} First ${error}` : said];
  });
}

/** Replies between the user's request and the newest build that say what was tried, at most. */
const REMEMBERED = 5;

/**
 * Shortens a long task before it is sent again: only the newest picture, and only the newest builds in full. Older builds were replaced
 * by later ones, so they are left out, and one line for each says how it ended. They are not sent with a placeholder in place of their
 * program: a small model takes that for an example, and sends the placeholder as its next edit.
 */
export function trimTask<M extends { readonly role: string; readonly content: readonly unknown[] }>(messages: readonly M[], from: number, keep = 2): M[] {
  const results = messages.flatMap((m, i) => (i >= from && m.role === 'tool' ? [i] : []));
  const full = new Set(results.slice(-keep));
  // The newest version of the program always stays, also after pictures and look-ups.
  const holds = (m: M | undefined, tools: readonly string[]): boolean => (m?.content as { type: string; name?: string }[] | undefined)?.some((p) => p.type === 'tool_call' && tools.includes(p.name ?? '')) ?? false;
  const holdsProgram = (m: M | undefined): boolean => holds(m, ['read_model', 'write_model', 'edit_model']);
  const program = results.filter((i) => holdsProgram(messages[i - 1])).at(-1);
  if (program !== undefined) full.add(program);
  // What was looked up is needed until it is used. Cut short, a model would look it up again and again.
  for (const i of results) if (i > (program ?? -1) && holds(messages[i - 1], ['language_reference', 'recipe'])) full.add(i);
  const newest = results.at(-1);
  const first = Math.min(...full);
  // What came before the first build that stays: its programs, and the words around them.
  const gone = (i: number): boolean => {
    if (i < from || program === undefined || i >= first - 1) return false;
    const m = messages[i]!;
    return m.role === 'tool' ? holdsProgram(messages[i - 1]) : m.role !== 'assistant' || holdsProgram(m) || messages[i + 1]?.role !== 'tool';
  };
  const past = messages.flatMap((m, i) => (gone(i) && m.role === 'tool' ? outcomeOf(m) : [])).slice(-REMEMBERED);
  return messages.flatMap((m, i) => {
    if (gone(i)) return [];
    if (i < from || m.role !== 'tool') return [m];
    let content = m.content as { type: string; content?: ToolResultPart[] }[];
    if (i !== newest) {
      content = content.map((p) => {
        if (p.type !== 'tool_result' || !p.content) return p;
        const parts = p.content.filter((x) => x.type === 'text').map((x) => (full.has(i) || x.type !== 'text' || x.text.length < 400 ? x : text(`${x.text.slice(0, 300)}\n... (the rest is left out)`)));
        return { ...p, content: parts.length > 0 ? parts : [text('(picture of an earlier build)')] };
      });
    }
    if (i === first && past.length > 0) {
      const note = text(`Earlier in this task:\n${past.map((l) => `- ${l}`).join('\n')}\n`);
      content = content.map((p, k) => (k === 0 && p.type === 'tool_result' ? { ...p, content: [note, ...(p.content ?? [])] } : p));
    }
    return [{ ...m, content } as M];
  });
}
