// The user guide's pages. Each page is a Markdown file in ./content, bundled at build time, so the guide works offline.
//
// A page may start with a small block between two lines of "---": `order: 3` sorts it within its section, and
// `status: coming` marks a page for a feature that is not in this version. The first "# " line is the title. The text
// {{product}} is replaced with the product name from the central config, so the name is written in one place only.
//
// Tool pages are named after the tool's id: tools/part/<id>.md for each part tool (partTools() in app/part-tools.ts),
// and tools/sketch/<group>.md for each sketch toolbar group (TOOL_GROUPS in sketch/tools/catalog.ts). The test in
// guide.test.ts fails when one is missing, so the guide cannot fall behind the toolbars.

import { PRODUCT_NAME } from '@cad/config';

export type GuideSection = 'Guide' | 'Part tools' | 'Sketch tools';

export interface GuidePage {
  /** The path under ./content without ".md", for example "tools/part/extrude". */
  readonly id: string;
  readonly section: GuideSection;
  readonly title: string;
  readonly order: number;
  readonly coming: boolean;
  /** The Markdown after the title, with the product name filled in. */
  readonly body: string;
}

const SECTION_ORDER: readonly GuideSection[] = ['Guide', 'Part tools', 'Sketch tools'];

const RAW = import.meta.glob('./content/**/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/** The id of a page from its file path, for example "./content/tools/part/extrude.md" gives "tools/part/extrude". */
export function pageIdOf(path: string): string {
  return path.replace(/^\.\/content\//, '').replace(/\.md$/, '');
}

/** The section a page belongs to, from its id. */
export function sectionOf(id: string): GuideSection {
  if (id.startsWith('tools/part/')) return 'Part tools';
  if (id.startsWith('tools/sketch/')) return 'Sketch tools';
  return 'Guide';
}

/** Splits a page into its settings and its text. The settings block is optional. */
export function parseFrontMatter(source: string): { meta: Record<string, string>; rest: string } {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(source);
  if (!m) return { meta: {}, rest: source };
  const meta: Record<string, string> = {};
  for (const line of m[1]!.split('\n')) {
    const kv = /^([a-z]+):\s*(.*)$/.exec(line.trim());
    if (kv) meta[kv[1]!] = kv[2]!.trim();
  }
  return { meta, rest: source.slice(m[0].length) };
}

/** Turns one page's source into a GuidePage. Throws when the page has no title, so an empty page cannot ship. */
export function parsePage(id: string, source: string, product: string = PRODUCT_NAME): GuidePage {
  const { meta, rest } = parseFrontMatter(source);
  const titleLine = /^# (.+)$/m.exec(rest);
  if (!titleLine) throw new Error(`guide page ${id} has no "# " title`);
  const title = titleLine[1]!.trim();
  const body = rest
    .replace(titleLine[0], '')
    .replace(/^\n+/, '')
    .replaceAll('{{product}}', product);
  const order = Number(meta.order ?? '1000');
  return {
    id,
    section: sectionOf(id),
    title,
    order: Number.isFinite(order) ? order : 1000,
    coming: meta.status === 'coming',
    body,
  };
}

/** Every page, in the order the guide lists them: the Guide, then the part tools, then the sketch tools. */
export function sortPages(pages: readonly GuidePage[]): GuidePage[] {
  return [...pages].sort(
    (a, b) =>
      SECTION_ORDER.indexOf(a.section) - SECTION_ORDER.indexOf(b.section) ||
      a.order - b.order ||
      a.id.localeCompare(b.id),
  );
}

export const GUIDE_PAGES: readonly GuidePage[] = sortPages(
  Object.entries(RAW).map(([path, source]) => parsePage(pageIdOf(path), source)),
);

export function pageById(id: string, pages: readonly GuidePage[] = GUIDE_PAGES): GuidePage | undefined {
  return pages.find((p) => p.id === id);
}

/** The pages whose title or text contains every word of the query, ignoring case. An empty query finds nothing. */
export function searchPages(query: string, pages: readonly GuidePage[] = GUIDE_PAGES): GuidePage[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0) return [];
  return pages.filter((p) => {
    const text = `${p.title}\n${p.body}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
