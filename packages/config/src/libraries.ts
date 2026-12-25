// The two libraries under the LGPL can be replaced by a person's own build, without building the app again (ADR-038): the file
// engines.json beside the app names another file for each. An empty name, or no such file, means the one that came with the app.

export const LIBRARIES_FILE = 'engines.json';

export type LibraryName = 'geometry' | 'sketches';

/** The address of a library: the one that engines.json names, else the one that came with the app. */
export async function libraryUrl(name: LibraryName, own: string, appBase: string, get: (url: string) => Promise<{ readonly ok: boolean; json(): Promise<unknown> }> = (url) => fetch(url, { cache: 'no-cache' })): Promise<string> {
  const file = new URL(LIBRARIES_FILE, appBase).href;
  let named: unknown;
  try {
    const answer = await get(file);
    named = answer.ok ? ((await answer.json()) as Record<string, unknown> | null)?.[name] : undefined;
  } catch {
    // No such file: a server may answer with a page instead.
    return own;
  }
  return typeof named === 'string' && named.trim() !== '' ? new URL(named.trim(), file).href : own;
}
