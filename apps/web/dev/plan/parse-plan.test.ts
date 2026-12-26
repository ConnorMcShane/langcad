import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { overallOf, parsePlan, stepsOf, countByStatus, splitRow, splitOptions, isRecommendedOption } from './parse-plan';
import { parseIsoDay, dayToIso, formatDay, localToday } from './dates';

const GOOD = `# Plan

Updated: 2026-12-16 11:15

## Decisions

Questions for you. Answer in chat.

| ID | Decision | Options | Recommendation | Asked |
|---|---|---|---|---|
| D1 | Slider or number for sizes | A: slider; B: number only | B: number only | 2026-12-17 09:30 |
| D2 | Name for the release | Keep the plan name; Pick a new name | Keep the plan name | 2026-12-18 |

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

describe('parsePlan: the Decisions section', () => {
  const DECISIONS_HEAD = '## Decisions\n\n| ID | Decision | Options | Recommendation | Asked |\n|---|---|---|---|---|\n';

  it('reads open decisions in file order with options, recommendation and the asked stamp', () => {
    const plan = parsePlan(GOOD);
    expect(plan.problems).toEqual([]);
    expect(plan.decisions.map((d) => d.id)).toEqual(['D1', 'D2']);
    expect(plan.decisions[0]).toMatchObject({
      decision: 'Slider or number for sizes',
      options: ['A: slider', 'B: number only'],
      recommendation: 'B: number only',
    });
    expect(dayToIso(plan.decisions[0]!.asked.day)).toBe('2026-12-17');
    expect(plan.decisions[0]!.asked.time).toBe('09:30');
    expect(plan.decisions[1]!.asked.time).toBeNull();
  });

  it('accepts an empty table: no decisions and no problems', () => {
    const src = GOOD.replace(
      /## Decisions[\s\S]*?\n\n## Releases/,
      `${DECISIONS_HEAD}\n## Releases`,
    );
    const plan = parsePlan(src);
    expect(plan.decisions).toEqual([]);
    expect(plan.problems).toEqual([]);
  });

  it('accepts a Decisions heading with no table at all as empty', () => {
    const src = GOOD.replace(/## Decisions[\s\S]*?\n\n## Releases/, '## Decisions\n\nNo decisions need you right now.\n\n## Releases');
    const plan = parsePlan(src);
    expect(plan.decisions).toEqual([]);
    expect(plan.problems).toEqual([]);
  });

  it('reports a missing Decisions section', () => {
    const src = GOOD.replace(/## Decisions[\s\S]*?\n\n## Releases/, '## Releases');
    expect(messages(src)).toContain('No "## Decisions" section was found. Write it even when no decision is open.');
  });

  it('reports a missing column and reads none of the decisions', () => {
    const src = GOOD.replace('| ID | Decision | Options | Recommendation | Asked |', '| ID | Decision | Options | Asked |').replace(
      '| D1 | Slider or number for sizes | A: slider; B: number only | B: number only | 2026-12-17 09:30 |',
      '| D1 | Slider or number for sizes | A: slider; B: number only | 2026-12-17 09:30 |',
    );
    const plan = parsePlan(src);
    expect(messages(src)).toContain('The Decisions table is missing the "Recommendation" column. Its rows were not read.');
    expect(plan.decisions).toEqual([]);
  });

  it('reports a row with the wrong number of cells', () => {
    const src = GOOD.replace('| D2 | Name for the release | Keep the plan name; Pick a new name | Keep the plan name | 2026-12-18 |', '| D2 | Name for the release | Keep the plan name |');
    const plan = parsePlan(src);
    expect(messages(src).some((m) => m.includes('This decision row has 3 cells, but the header has 5'))).toBe(true);
    expect(plan.decisions.map((d) => d.id)).toEqual(['D1']);
  });

  it('reports a row with no ID, no decision text, no options, no recommendation or a bad Asked date', () => {
    const cases: [string, string][] = [
      ['| | Slider | A; B | A | 2026-12-17 |', 'This decision row has no ID. It was not read.'],
      ['| D9 | | A; B | A | 2026-12-17 |', 'Decision D9 has no decision text. It was not read.'],
      ['| D9 | Pick | ; | A | 2026-12-17 |', 'Decision D9 has no options. It was not read.'],
      ['| D9 | Pick | A; B |  | 2026-12-17 |', 'Decision D9 has no recommendation. It was not read.'],
      ['| D9 | Pick | A; B | A | 2026-02-30 |', 'Decision D9 has an Asked date "2026-02-30" that is not YYYY-MM-DD. It was not read.'],
    ];
    for (const [row, expected] of cases) {
      const src = GOOD.replace('| D2 | Name for the release | Keep the plan name; Pick a new name | Keep the plan name | 2026-12-18 |', row);
      const plan = parsePlan(src);
      expect(messages(src)).toContain(expected);
      expect(plan.decisions.map((d) => d.id)).toEqual(['D1']);
    }
  });

  it('reports a duplicate decision ID and keeps the first', () => {
    const src = GOOD.replace('| D2 | Name', '| D1 | Name');
    const plan = parsePlan(src);
    expect(messages(src)).toContain('Decision ID "D1" appears more than once. The later row was not read.');
    expect(plan.decisions.map((d) => d.decision)).toEqual(['Slider or number for sizes']);
  });

  it('keeps the other sections parsing as before when the Decisions section is present', () => {
    const plan = parsePlan(GOOD);
    expect(plan.releases.map((r) => r.id)).toEqual(['R0', 'R1', 'R4', 'R5']);
    expect(plan.history).toHaveLength(2);
    expect(plan.areas.map((a) => a.name)).toEqual(['Sketching', 'Solids']);
  });
});

describe('splitOptions', () => {
  it('splits on semicolons, or on " / " when there is no semicolon', () => {
    expect(splitOptions('A: slider; B: number only')).toEqual(['A: slider', 'B: number only']);
    expect(splitOptions('Build it now / before release')).toEqual(['Build it now', 'before release']);
    expect(splitOptions('AC/DC style; plain')).toEqual(['AC/DC style', 'plain']);
    expect(splitOptions(' ; ')).toEqual([]);
  });

  it('reads the " / " form in a decision row and marks the recommendation', () => {
    const src = GOOD.replace(
      '| D2 | Name for the release | Keep the plan name; Pick a new name | Keep the plan name | 2026-12-18 |',
      '| D2 | Ship order | Ship R5 first / Do R6 first | Ship R5 first | 2026-12-18 |',
    );
    const plan = parsePlan(src);
    expect(plan.problems).toEqual([]);
    expect(plan.decisions[1]!.options).toEqual(['Ship R5 first', 'Do R6 first']);
  });
});

describe('isRecommendedOption', () => {
  it('matches the same text, or a label such as "B" in front of the option', () => {
    expect(isRecommendedOption('B: number only', 'B: number only')).toBe(true);
    expect(isRecommendedOption('B: number only', 'B')).toBe(true);
    expect(isRecommendedOption('A: slider', 'B')).toBe(false);
    expect(isRecommendedOption('Keep the plan name', 'Keep the plan name')).toBe(true);
    expect(isRecommendedOption('Keep the plan name', '')).toBe(false);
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

describe('docs/notes/PLAN.md', () => {
  it('reads with no problems', () => {
    const here = fileURLToPath(new URL('.', import.meta.url));
    const source = readFileSync(`${here}../../../../docs/notes/PLAN.md`, 'utf8');
    const plan = parsePlan(source);
    expect(plan.problems).toEqual([]);
    expect(plan.releases.length).toBeGreaterThan(0);
    expect(plan.areas.length).toBeGreaterThan(0);
  });
});

describe('what is left', () => {
  const HEAD = '| Step | Item | Status | What you get |\n|---|---|---|---|\n';
  it('keeps the steps in order, with their items together', () => {
    const plan = parsePlan(GOOD.replace('## Releases', `## Left to do\n\n${HEAD}| One | A | live | x |\n| Two | B | planned | |\n| One | C | building | y |\n\n## Releases`));
    expect(plan.problems).toEqual([]);
    expect(stepsOf(plan.todo).map((s) => [s.name, s.items.map((t) => t.name)])).toEqual([['One', ['A', 'C']], ['Two', ['B']]]);
  });
  it('counts the whole app, without what is for later, and rounds down', () => {
    const plan = parsePlan(GOOD.replace('## Releases', `## Left to do\n\n${HEAD}| One | A | live | x |\n| Later | B | planned | |\n\n## Releases`));
    // One of five features is live, and one of one step item.
    expect(overallOf(plan)).toEqual({ done: 2, total: 6, percent: 33 });
  });
  it('says which row it could not read', () => {
    const plan = parsePlan(GOOD.replace('## Releases', `## Left to do\n\n${HEAD}| One | A | soon | x |\n\n## Releases`));
    expect(plan.todo).toEqual([]);
    expect(plan.problems[0]!.message).toContain('"soon"');
  });
  it('the real file has no problems and something left', () => {
    const plan = parsePlan(readFileSync(fileURLToPath(new URL('../../../../docs/notes/PLAN.md', import.meta.url)), 'utf8'));
    expect(plan.problems).toEqual([]);
  });
});
