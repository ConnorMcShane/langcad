import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parsePlan, countByStatus, splitRow } from './parse-plan';
import { parseIsoDay, dayToIso, formatDay, localToday } from './dates';

const GOOD = `# Plan

Updated: 2026-12-16 11:15

## Releases

| ID | Release | What you can do | Status | From | To |
|---|---|---|---|---|---|
| R0 | Foundations | Open the app | live | 2026-12-14 | 2026-12-15 |
| R1 | Sketch in the app | Draw | building | 2026-12-16 | 2026-12-16 |
| R4 | Everyday sketching | Trim | planned | 2026-12-18 | 2026-12-20 |
| R5 | Mechanical parts | Holes | planned | 2026-12-20 | 2026-12-23 |

## History

| Date | What landed |
|---|---|
| 2026-12-14 21:06 | App shell and workspace |
| 2026-12-15 | Solid modelling engine |

## Features

### Sketching

| Feature | Status | Release | Note |
|---|---|---|---|
| Start a sketch | built | R1 | On Top, Front and Right |
| Undo inside a sketch | built | R1 | |
| Sketch on a face | planned | R4 | |

### Solids

| Feature | Status | Release | Note |
|---|---|---|---|
| Extrude | live | R0 | |
| Combine parts | engine | R5 | Works inside extrude |
`;

function messages(source: string): string[] {
  return parsePlan(source).problems.map((p) => p.message);
}

describe('parsePlan: a well-formed file', () => {
  const plan = parsePlan(GOOD);

  it('reads the updated stamp', () => {
    expect(plan.updated).not.toBeNull();
    expect(dayToIso(plan.updated!.day)).toBe('2026-12-16');
    expect(plan.updated!.time).toBe('11:15');
  });

  it('reads releases with their dates and status', () => {
    expect(plan.releases.map((r) => r.id)).toEqual(['R0', 'R1', 'R4', 'R5']);
    expect(plan.releases[0]).toMatchObject({ name: 'Foundations', status: 'live', does: 'Open the app' });
    expect(dayToIso(plan.releases[0]!.from)).toBe('2026-12-14');
    expect(dayToIso(plan.releases[0]!.to)).toBe('2026-12-15');
  });

  it('reads history with and without a time', () => {
    expect(plan.history).toHaveLength(2);
    expect(plan.history[0]).toMatchObject({ time: '21:06', text: 'App shell and workspace' });
    expect(plan.history[1]!.time).toBeNull();
  });

  it('groups features by area, in file order', () => {
    expect(plan.areas.map((a) => a.name)).toEqual(['Sketching', 'Solids']);
    expect(plan.areas[0]!.features.map((f) => f.name)).toEqual(['Start a sketch', 'Undo inside a sketch', 'Sketch on a face']);
    expect(plan.areas[0]!.features[0]).toMatchObject({ status: 'built', release: 'R1', note: 'On Top, Front and Right' });
    expect(plan.areas[1]!.features[1]).toMatchObject({ status: 'engine', release: 'R5' });
  });

  it('reports no problems', () => {
    expect(plan.problems).toEqual([]);
  });

  it('counts features by status with every status present', () => {
    const all = plan.areas.flatMap((a) => a.features);
    expect(countByStatus(all)).toEqual({ live: 1, built: 2, building: 0, engine: 1, planned: 1 });
  });
});

describe('parsePlan: problems are visible, never silent', () => {
  it('names an unknown feature status with its line and keeps it out of the counts', () => {
    const src = GOOD.replace('| Sketch on a face | planned | R4 | |', '| Sketch on a face | maybe | R4 | |');
    const plan = parsePlan(src);
    expect(plan.problems).toHaveLength(1);
    const problem = plan.problems.find((p) => p.message.includes('unknown status "maybe"'));
    expect(problem).toBeDefined();
    expect(problem!.line).toBe(src.split('\n').findIndex((l) => l.includes('Sketch on a face')) + 1);
    expect(plan.areas[0]!.features.map((f) => f.name)).not.toContain('Sketch on a face');
  });

  it('reports an unknown release status and drops that release', () => {
    const src = GOOD.replace('| R1 | Sketch in the app | Draw | building |', '| R1 | Sketch in the app | Draw | nearly |');
    const plan = parsePlan(src);
    expect(messages(src).some((m) => m.includes('Release R1 has the unknown status "nearly"'))).toBe(true);
    expect(plan.releases.map((r) => r.id)).toEqual(['R0', 'R4', 'R5']);
  });

  it('reports a feature that points to a release that does not exist, and still shows it', () => {
    const src = GOOD.replace('| Extrude | live | R0 | |', '| Extrude | live | R9x | |');
    const plan = parsePlan(src);
    expect(messages(src)).toContain('"Extrude" points to release "R9x", which is not in the Releases table.');
    expect(plan.areas[1]!.features.map((f) => f.name)).toContain('Extrude');
  });

  it('reports a missing column and reads none of that table', () => {
    const src = GOOD.replace('| ID | Release | What you can do | Status | From | To |', '| ID | Release | What you can do | Status | From |').replace(
      '| R0 | Foundations | Open the app | live | 2026-12-14 | 2026-12-15 |',
      '| R0 | Foundations | Open the app | live | 2026-12-14 |',
    );
    const plan = parsePlan(src);
    expect(messages(src)).toContain('The Releases table is missing the "To" column. Its rows were not read.');
    expect(plan.releases).toEqual([]);
  });

  it('reports a missing Features area heading', () => {
    const src = GOOD.replace('### Sketching\n', '');
    expect(messages(src).some((m) => m.includes('no ### area heading'))).toBe(true);
  });

  it('reports a bad date and a release that ends before it starts', () => {
    const src = GOOD.replace('| 2026-12-16 | 2026-12-16 |', '| 2026-02-30 | 2026-12-16 |').replace('| 2026-12-14 | 2026-12-15 |', '| 2026-12-15 | 2026-12-14 |');
    const msgs = messages(src);
    expect(msgs.some((m) => m.includes('From date "2026-02-30"'))).toBe(true);
    expect(msgs.some((m) => m.includes('R0 ends before it starts'))).toBe(true);
  });

  it('reports a row with the wrong number of cells', () => {
    const src = GOOD.replace('| Undo inside a sketch | built | R1 | |', '| Undo inside a sketch | built | R1 |');
    expect(messages(src).some((m) => m.includes('has 3 cells, but the header has 4'))).toBe(true);
  });

  it('reports a missing Updated line and a missing section', () => {
    const src = GOOD.replace('Updated: 2026-12-16 11:15', '').replace('## History', '## Notes');
    const msgs = messages(src);
    expect(msgs).toContain('The file has no "Updated:" line.');
    expect(msgs).toContain('No table under "## History" was found.');
  });

  it('reports an unreadable Updated stamp', () => {
    expect(messages(GOOD.replace('Updated: 2026-12-16 11:15', 'Updated: tomorrow'))).toContain(
      'The "Updated:" line needs a date such as 2026-12-16 11:15.',
    );
  });

  it('reports a duplicate release ID and keeps the first', () => {
    const src = GOOD.replace('| R1 | Sketch in the app |', '| R0 | Sketch in the app |');
    const plan = parsePlan(src);
    expect(messages(src).some((m) => m.includes('Release ID "R0" appears more than once'))).toBe(true);
    expect(plan.releases.map((r) => r.name)).toEqual(['Foundations', 'Everyday sketching', 'Mechanical parts']);
  });

  it('reports a history row with no text', () => {
    expect(messages(GOOD.replace('| 2026-12-15 | Solid modelling engine |', '| 2026-12-15 | |'))).toContain(
      'This history row has no text. It was not read.',
    );
  });
});

describe('splitRow and helpers', () => {
  it('splits cells with or without outer pipes and keeps empty cells', () => {
    expect(splitRow('| a | b |  |')).toEqual(['a', 'b', '']);
    expect(splitRow('a | b')).toEqual(['a', 'b']);
    expect(splitRow('| a \\| b | c |')).toEqual(['a | b', 'c']);
  });

  it('accepts only real calendar dates', () => {
    expect(parseIsoDay('2026-12-16')).not.toBeNull();
    expect(parseIsoDay('2024-02-29')).not.toBeNull();
    expect(parseIsoDay('2025-02-29')).toBeNull();
    expect(parseIsoDay('16/12/2026')).toBeNull();
  });

  it('formats days in short form without time zone drift', () => {
    expect(formatDay(parseIsoDay('2026-12-16')!)).toBe('Dec 16');
  });

  it('computes the reader day from the local calendar date', () => {
    const now = new Date(2026, 11, 16, 23, 59);
    expect(dayToIso(localToday(now))).toBe('2026-12-16');
  });
});

describe('docs/PLAN.md', () => {
  it('reads with no problems', () => {
    const here = fileURLToPath(new URL('.', import.meta.url));
    const source = readFileSync(`${here}../../../../docs/PLAN.md`, 'utf8');
    const plan = parsePlan(source);
    expect(plan.problems).toEqual([]);
    expect(plan.releases.length).toBeGreaterThan(0);
    expect(plan.areas.length).toBeGreaterThan(0);
  });
});
