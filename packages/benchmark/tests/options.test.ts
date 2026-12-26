import { describe, expect, it } from 'vitest';
import { checkOptions } from '../src/run/options';

describe('the options of the benchmark command', () => {
  const check = (...args: string[]) => () => checkOptions(args, ['model', 'task', 'note'], ['trial']);

  it('takes what it knows', () => {
    expect(check('--model', 'haiku', '--trial', '--note', 'what changed')).not.toThrow();
    expect(check()).not.toThrow();
  });

  it('refuses an option it does not know, so that a slip does not start a whole run', () => {
    expect(check('--model', 'haiku', '--only', 'machine-3-robot-arm')).toThrow("'--only' is not an option. There are: --model, --task, --note, --trial.");
    expect(check('haiku')).toThrow("'haiku' is not an option");
  });

  it('refuses an option without its value', () => {
    expect(check('--model', 'haiku', '--task')).toThrow('--task needs a value');
    expect(check('--task', '--trial')).toThrow('--task needs a value');
  });
});
