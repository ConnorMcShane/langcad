/**
 * Refuses an option that the command does not know. Ignored, a slip such as `--only` for `--task` starts a whole run,
 * and that spends the plan of the user.
 */
export function checkOptions(args: readonly string[], withValue: readonly string[], alone: readonly string[]): void {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    const name = a.startsWith('--') ? a.slice(2) : undefined;
    if (name !== undefined && alone.includes(name)) continue;
    if (name === undefined || !withValue.includes(name)) throw new Error(`'${a}' is not an option. There are: ${[...withValue, ...alone].map((o) => `--${o}`).join(', ')}.`);
    const value = args[++i];
    if (value === undefined || value.startsWith('--')) throw new Error(`${a} needs a value after it.`);
  }
}
