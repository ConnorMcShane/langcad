/**
 * Strict reader for docs/notes/PLAN.md. It never guesses and never drops a row silently: every problem becomes a
 * Problem with its line number, and the page shows the list. Rows that cannot be read are left out of the counts
 * and the timeline, and the problem stays visible until the file is fixed.
 *
 * Expected layout (see the top of docs/notes/PLAN.md):
 *   Updated: YYYY-MM-DD HH:MM
 *   ## Decisions  table: ID | Decision | Options | Recommendation | Asked (open decisions only; may be empty)
 *   ## Left to do table: Step | Item | Status | What you get. Rows of one step stand together, in the order of the work.
 *                 The step "Later" is not needed for a finished app and is not counted.
 *   ## Releases   table: ID | Release | What you can do | Status | From | To
 *   ## History    table: Date | What landed
 *   ## Features   one ### heading per area, each with a table: Feature | Status | Release | Note
 */
import { parseIsoDay, parseStamp } from './dates';
import { isStatus, type Status } from './status';

export interface Problem {
  /** 1-based line in the plan file, or null when the problem is about the whole file. */
  line: number | null;
  message: string;
}

export interface Release {
  id: string;
  name: string;
  does: string;
  status: Status;
  /** Day numbers (see dates.ts). Both inclusive. */
  from: number;
  to: number;
  line: number;
}

export interface HistoryEntry {
  day: number;
  time: string | null;
  text: string;
  line: number;
}

export interface Feature {
  area: string;
  name: string;
  status: Status;
  release: string;
  note: string;
  line: number;
}

/** One thing that is still to be done, or was done in the steps that are open. */
export interface Todo {
  step: string;
  name: string;
  status: Status;
  gives: string;
  line: number;
}

export interface Area {
  name: string;
  features: Feature[];
}

/** A question the user answers in chat. Options are separated by semicolons, or by " / " when there is no semicolon. */
export interface Decision {
  id: string;
  decision: string;
  options: string[];
  recommendation: string;
  asked: { day: number; time: string | null };
  line: number;
}

export interface Plan {
  /** The "Updated:" stamp, or null when the line is missing or unreadable. */
  updated: { day: number; time: string | null } | null;
  decisions: Decision[];
  todo: Todo[];
  releases: Release[];
  history: HistoryEntry[];
  areas: Area[];
  problems: Problem[];
}

export const DECISION_COLUMNS = ['ID', 'Decision', 'Options', 'Recommendation', 'Asked'] as const;
export const TODO_COLUMNS = ['Step', 'Item', 'Status', 'What you get'] as const;
export const RELEASE_COLUMNS = ['ID', 'Release', 'What you can do', 'Status', 'From', 'To'] as const;
export const HISTORY_COLUMNS = ['Date', 'What landed'] as const;
export const FEATURE_COLUMNS = ['Feature', 'Status', 'Release', 'Note'] as const;

interface TableRow {
  line: number;
  cells: string[];
}

/** Splits a markdown table row into trimmed cells. A leading and trailing pipe are optional. */
export function splitRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith('|')) text = text.slice(1);
  if (text.endsWith('|') && !text.endsWith('\\|')) text = text.slice(0, -1);
  return text.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
}

function isSeparator(line: string | undefined): boolean {
  if (line === undefined) return false;
  const t = line.trim();
  return t.startsWith('|') && /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?$/.test(t);
}

/** Finds each expected column by name (case-insensitive). Returns null and records problems for missing columns. */
function columnIndex(
  header: string[],
  expected: readonly string[],
  table: string,
  line: number,
  problems: Problem[],
): number[] | null {
  const lower = header.map((h) => h.toLowerCase());
  const indices: number[] = [];
  let ok = true;
  for (const name of expected) {
    const idx = lower.indexOf(name.toLowerCase());
    if (idx < 0) {
      problems.push({ line, message: `The ${table} table is missing the "${name}" column. Its rows were not read.` });
      ok = false;
    }
    indices.push(idx);
  }
  return ok ? indices : null;
}

interface Section {
  /** Heading text of the current ## section, or null before the first one. */
  name: string | null;
  /** Heading text of the current ### area, or null. */
  area: string | null;
}

export function parsePlan(source: string): Plan {
  const lines = source.split(/\r?\n/);
  const problems: Problem[] = [];
  const decisions: Decision[] = [];
  const todo: Todo[] = [];
  const releases: Release[] = [];
  const history: HistoryEntry[] = [];
  const areaOrder: string[] = [];
  const areaFeatures = new Map<string, Feature[]>();
  const found = { decisions: false, releases: false, history: false, features: false };
  let updated: Plan['updated'] = null;
  let updatedSeen = false;
  const section: Section = { name: null, area: null };

  let i = 0;
  while (i < lines.length) {
    const raw = lines[i] ?? '';
    const line = raw.trim();
    const lineNo = i + 1;

    if (line.startsWith('## ') && !line.startsWith('### ')) {
      section.name = line.slice(3).trim();
      section.area = null;
      // A Decisions section may be empty: the heading alone is enough, and a table with no rows is valid.
      if (section.name.toLowerCase() === 'decisions') found.decisions = true;
      i++;
      continue;
    }
    if (line.startsWith('### ')) {
      section.area = line.slice(4).trim();
      i++;
      continue;
    }
    if (/^Updated:/i.test(line)) {
      updatedSeen = true;
      const stamp = parseStamp(line.replace(/^Updated:/i, ''));
      if (stamp) updated = stamp;
      else problems.push({ line: lineNo, message: `The "Updated:" line needs a date such as 2026-12-16 11:15.` });
      i++;
      continue;
    }
    if (line.startsWith('|') && isSeparator(lines[i + 1])) {
      const header = splitRow(line);
      const rows: TableRow[] = [];
      let j = i + 2;
      while (j < lines.length && (lines[j] ?? '').trim().startsWith('|')) {
        rows.push({ line: j + 1, cells: splitRow(lines[j] ?? '') });
        j++;
      }
      const name = (section.name ?? '').toLowerCase();
      if (name === 'decisions') {
        readDecisions(header, rows, lineNo, decisions, problems);
      } else if (name === 'left to do') {
        readTodo(header, rows, lineNo, todo, problems);
      } else if (name === 'releases') {
        found.releases = true;
        readReleases(header, rows, lineNo, releases, problems);
      } else if (name === 'history') {
        found.history = true;
        readHistory(header, rows, lineNo, history, problems);
      } else if (name === 'features') {
        found.features = true;
        if (section.area === null) {
          problems.push({ line: lineNo, message: 'This Features table has no ### area heading above it. Its rows were not read.' });
        } else {
          if (!areaFeatures.has(section.area)) {
            areaOrder.push(section.area);
            areaFeatures.set(section.area, []);
          }
          readFeatures(header, rows, lineNo, section.area, areaFeatures.get(section.area)!, problems);
        }
      }
      i = j;
      continue;
    }
    i++;
  }

  if (!updatedSeen) problems.push({ line: null, message: 'The file has no "Updated:" line.' });
  if (!found.decisions) problems.push({ line: null, message: 'No "## Decisions" section was found. Write it even when no decision is open.' });
  if (!found.releases) problems.push({ line: null, message: 'No table under "## Releases" was found.' });
  if (!found.history) problems.push({ line: null, message: 'No table under "## History" was found.' });
  if (!found.features) problems.push({ line: null, message: 'No table under "## Features" was found.' });

  const releaseIds = new Set(releases.map((r) => r.id));
  const areas: Area[] = areaOrder.map((name) => ({ name, features: areaFeatures.get(name) ?? [] }));
  for (const area of areas) {
    for (const f of area.features) {
      if (!releaseIds.has(f.release)) {
        problems.push({
          line: f.line,
          message: `"${f.name}" points to release "${f.release || '(none)'}", which is not in the Releases table.`,
        });
      }
    }
  }

  problems.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  return { updated, decisions, todo, releases, history, areas, problems };
}

/** Splits an Options cell: on semicolons, or on " / " when the cell has no semicolon. Empty parts are dropped. */
export function splitOptions(cell: string): string[] {
  const parts = cell.includes(';') ? cell.split(';') : cell.split(' / ');
  return parts.map((o) => o.trim()).filter((o) => o.length > 0);
}

/** Reads open decisions. A row needs an ID, a decision, at least one option, a recommendation and a valid Asked stamp. */
function readDecisions(header: string[], rows: TableRow[], tableLine: number, out: Decision[], problems: Problem[]): void {
  const idx = columnIndex(header, DECISION_COLUMNS, 'Decisions', tableLine, problems);
  if (!idx) return;
  const [iId, iDecision, iOptions, iRecommendation, iAsked] = idx as [number, number, number, number, number];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.cells.length !== header.length) {
      problems.push({ line: row.line, message: `This decision row has ${row.cells.length} cells, but the header has ${header.length}. It was not read.` });
      continue;
    }
    const c = row.cells;
    const id = c[iId] ?? '';
    const label = id || '(no ID)';
    if (!id) {
      problems.push({ line: row.line, message: 'This decision row has no ID. It was not read.' });
      continue;
    }
    if (seen.has(id)) {
      problems.push({ line: row.line, message: `Decision ID "${id}" appears more than once. The later row was not read.` });
      continue;
    }
    const decision = c[iDecision] ?? '';
    if (!decision) {
      problems.push({ line: row.line, message: `Decision ${label} has no decision text. It was not read.` });
      continue;
    }
    const options = splitOptions(c[iOptions] ?? '');
    if (options.length === 0) {
      problems.push({ line: row.line, message: `Decision ${label} has no options. It was not read.` });
      continue;
    }
    const recommendation = c[iRecommendation] ?? '';
    if (!recommendation) {
      problems.push({ line: row.line, message: `Decision ${label} has no recommendation. It was not read.` });
      continue;
    }
    const asked = parseStamp(c[iAsked] ?? '');
    if (!asked) {
      problems.push({ line: row.line, message: `Decision ${label} has an Asked date "${c[iAsked] ?? ''}" that is not YYYY-MM-DD. It was not read.` });
      continue;
    }
    seen.add(id);
    out.push({ id, decision, options, recommendation, asked, line: row.line });
  }
}

function readTodo(header: string[], rows: TableRow[], tableLine: number, out: Todo[], problems: Problem[]): void {
  const idx = columnIndex(header, TODO_COLUMNS, 'Left to do', tableLine, problems);
  if (!idx) return;
  const [iStep, iName, iStatus, iGives] = idx as [number, number, number, number];
  for (const row of rows) {
    const c = row.cells;
    if (c.length !== header.length) {
      problems.push({ line: row.line, message: `This row of Left to do has ${c.length} cells, but the header has ${header.length}. It was not read.` });
      continue;
    }
    const [step, name, status] = [c[iStep] ?? '', c[iName] ?? '', c[iStatus] ?? ''];
    if (!step || !name || !isStatus(status)) {
      problems.push({ line: row.line, message: `This row of Left to do needs a step, an item and a known status, not "${status}". It was not read.` });
      continue;
    }
    out.push({ step, name, status, gives: c[iGives] ?? '', line: row.line });
  }
}

/** The step whose items are nice to have. */
export const LATER = 'Later';

/** The items of each step, in the order of the file. */
export function stepsOf(todo: readonly Todo[]): { name: string; items: Todo[] }[] {
  const out: { name: string; items: Todo[] }[] = [];
  for (const t of todo) {
    const step = out.find((s) => s.name === t.step);
    if (step) step.items.push(t);
    else out.push({ name: t.step, items: [t] });
  }
  return out;
}

/** How far the app is: what is in it, of that and everything still needed. Things count the same, whatever their size. */
export function overallOf(plan: Pick<Plan, 'areas' | 'todo'>): { done: number; total: number; percent: number } {
  const all = [...plan.areas.flatMap((a) => a.features), ...plan.todo.filter((t) => t.step !== LATER)];
  const done = all.filter((x) => x.status === 'live').length;
  // Rounded down: 100% is only for finished.
  return { done, total: all.length, percent: all.length === 0 ? 0 : Math.floor((100 * done) / all.length) };
}

function readReleases(header: string[], rows: TableRow[], tableLine: number, out: Release[], problems: Problem[]): void {
  const idx = columnIndex(header, RELEASE_COLUMNS, 'Releases', tableLine, problems);
  if (!idx) return;
  const [iId, iName, iDoes, iStatus, iFrom, iTo] = idx as [number, number, number, number, number, number];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.cells.length !== header.length) {
      problems.push({ line: row.line, message: `This release row has ${row.cells.length} cells, but the header has ${header.length}. It was not read.` });
      continue;
    }
    const c = row.cells;
    const id = c[iId] ?? '';
    const label = id || '(no ID)';
    let ok = true;
    if (!id) {
      problems.push({ line: row.line, message: 'This release row has no ID. It was not read.' });
      ok = false;
    } else if (seen.has(id)) {
      problems.push({ line: row.line, message: `Release ID "${id}" appears more than once. The later row was not read.` });
      ok = false;
    }
    const status = c[iStatus] ?? '';
    if (!isStatus(status)) {
      problems.push({
        line: row.line,
        message: `Release ${label} has the unknown status "${status}". Use live, built, building, engine or planned. It was not read.`,
      });
      ok = false;
    }
    const from = parseIsoDay(c[iFrom] ?? '');
    const to = parseIsoDay(c[iTo] ?? '');
    if (from === null) {
      problems.push({ line: row.line, message: `Release ${label} has a From date "${c[iFrom] ?? ''}" that is not YYYY-MM-DD. It was not read.` });
      ok = false;
    }
    if (to === null) {
      problems.push({ line: row.line, message: `Release ${label} has a To date "${c[iTo] ?? ''}" that is not YYYY-MM-DD. It was not read.` });
      ok = false;
    }
    if (from !== null && to !== null && to < from) {
      problems.push({ line: row.line, message: `Release ${label} ends before it starts. It was not read.` });
      ok = false;
    }
    if (!ok || !isStatus(status) || from === null || to === null) continue;
    seen.add(id);
    out.push({ id, name: c[iName] ?? '', does: c[iDoes] ?? '', status: status as Status, from, to, line: row.line });
  }
}

function readHistory(header: string[], rows: TableRow[], tableLine: number, out: HistoryEntry[], problems: Problem[]): void {
  const idx = columnIndex(header, HISTORY_COLUMNS, 'History', tableLine, problems);
  if (!idx) return;
  const [iDate, iText] = idx as [number, number];
  for (const row of rows) {
    if (row.cells.length !== header.length) {
      problems.push({ line: row.line, message: `This history row has ${row.cells.length} cells, but the header has ${header.length}. It was not read.` });
      continue;
    }
    const stamp = parseStamp(row.cells[iDate] ?? '');
    if (!stamp) {
      problems.push({ line: row.line, message: `History date "${row.cells[iDate] ?? ''}" is not YYYY-MM-DD or YYYY-MM-DD HH:MM. The row was not read.` });
      continue;
    }
    const text = row.cells[iText] ?? '';
    if (!text) {
      problems.push({ line: row.line, message: 'This history row has no text. It was not read.' });
      continue;
    }
    out.push({ day: stamp.day, time: stamp.time, text, line: row.line });
  }
}

function readFeatures(
  header: string[],
  rows: TableRow[],
  tableLine: number,
  area: string,
  out: Feature[],
  problems: Problem[],
): void {
  const idx = columnIndex(header, FEATURE_COLUMNS, 'Features', tableLine, problems);
  if (!idx) return;
  const [iName, iStatus, iRelease, iNote] = idx as [number, number, number, number];
  for (const row of rows) {
    if (row.cells.length !== header.length) {
      problems.push({ line: row.line, message: `This feature row has ${row.cells.length} cells, but the header has ${header.length}. It was not read.` });
      continue;
    }
    const c = row.cells;
    const name = c[iName] ?? '';
    const status = c[iStatus] ?? '';
    if (!name) {
      problems.push({ line: row.line, message: 'This feature row has no name. It was not read.' });
      continue;
    }
    if (!isStatus(status)) {
      problems.push({
        line: row.line,
        message: `"${name}" has the unknown status "${status}". Use live, built, building, engine or planned. It was not read.`,
      });
      continue;
    }
    out.push({ area, name, status, release: c[iRelease] ?? '', note: c[iNote] ?? '', line: row.line });
  }
}

/** Counts items by status. Every status is present, even at zero. */
export function countByStatus<T extends { status: Status }>(items: readonly T[]): Record<Status, number> {
  const counts: Record<Status, number> = { live: 0, built: 0, building: 0, engine: 0, planned: 0 };
  for (const item of items) counts[item.status] += 1;
  return counts;
}

/**
 * True when an option is the recommended one: the same text, or the option starts with the recommendation followed by
 * a label separator ("B" matches "B: numbers only"). Used only to mark the option on the page.
 */
export function isRecommendedOption(option: string, recommendation: string): boolean {
  const o = option.trim().toLowerCase();
  const r = recommendation.trim().toLowerCase();
  if (!r) return false;
  return o === r || o.startsWith(`${r}:`) || o.startsWith(`${r})`) || o.startsWith(`${r}.`);
}
