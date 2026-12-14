// Canonical JSON (sorted keys, no whitespace, undefined properties dropped). Two values
// that mean the same thing always give the same string, so this is the input to every
// hash the document layer computes.

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'number' && !Number.isFinite(value)) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : canonicalJson(v))).join(',')}]`;
  const record = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of Object.keys(record).sort()) {
    const v = record[key];
    if (v === undefined) continue;
    parts.push(`${JSON.stringify(key)}:${canonicalJson(v)}`);
  }
  return `{${parts.join(',')}}`;
}
