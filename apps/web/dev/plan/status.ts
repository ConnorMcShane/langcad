/**
 * Status vocabulary for the plan page. The words are the ones the user reads, so "built" never looks like
 * "in the app". Shapes repeat the status in a form that does not depend on colour.
 */

export const STATUSES = ['live', 'built', 'building', 'engine', 'planned'] as const;

export type Status = (typeof STATUSES)[number];

export const STATUS_LABEL: Readonly<Record<Status, string>> = {
  live: 'In your app',
  built: 'Built, not in your app yet',
  building: 'Being built',
  engine: 'Engine only, no button yet',
  planned: 'Planned',
};

/** Short names for the filter chips and the summary line. */
export const STATUS_SHORT: Readonly<Record<Status, string>> = {
  live: 'In your app',
  built: 'Built, not in app',
  building: 'Being built',
  engine: 'Engine only',
  planned: 'Planned',
};

export function isStatus(value: string): value is Status {
  return (STATUSES as readonly string[]).includes(value);
}
