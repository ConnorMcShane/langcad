import { expect, it } from 'vitest';
import { chosenSizes, numbersIn } from '../src';

const names = (source: string, said: string, before = ''): string[] => chosenSizes(source, before, said).map((s) => s.name);

it('lists only the sizes that the request does not give', () => {
  const part = 'param width = 80 mm\nparam deep = 30 mm\nparam radius = 20 mm\nparam wall = 3 mm\nparam holes = 4\nparam inside = width - 2 * wall\n';
  expect(names(part, 'A box of 80 x 30 mm with a round of 40 and four holes')).toEqual(['wall']);
  expect(names(part, 'A box 8 x 3 cm, 3 mm thick')).toEqual(['radius', 'holes']);
  // What was there before was not chosen now.
  expect(names(part, '', part.replace('param wall = 3 mm', 'param wall = 2 mm'))).toEqual(['wall']);
  expect(chosenSizes(part, part, '')).toEqual([]);
});

it('reads units, fractions and words', () => {
  expect(numbersIn('1.5 cm')).toEqual([15]);
  expect(numbersIn('2,5 mm')).toEqual([2.5]);
  expect(numbersIn('1/4 inch')).toEqual([6.35]);
  expect(numbersIn('an M5 screw')).toEqual([5]);
  expect(numbersIn('two holes')).toEqual([2]);
});
