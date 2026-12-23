// The guide cannot fall behind the toolbars. Every tool in the part toolbar and every group in the sketch toolbar has a
// page, and every method of a split tool is named on its page. The pages are read from the same files the app bundles.

import { PRODUCT_NAME } from '@cad/config';
import { describe, expect, it } from 'vitest';
import { partTools } from '../app/part-tools';
import { TOOL_CATALOG, TOOL_GROUPS } from '../sketch/tools/catalog';
import { GUIDE_PAGES, pageById, parseFrontMatter, parsePage, pageIdOf, searchPages, sortPages } from './content';

const MIN_BODY = 40;

describe('every toolbar tool has a page', () => {
  it('each part tool has tools/part/<id>', () => {
    const missing = partTools()
      .map((t) => t.id)
      .filter((id) => pageById(`tools/part/${id}`) === undefined);
    expect(missing).toEqual([]);
  });

  it('each sketch toolbar group has tools/sketch/<group>', () => {
    const missing = TOOL_GROUPS.map((g) => g.id).filter((id) => pageById(`tools/sketch/${id}`) === undefined);
    expect(missing).toEqual([]);
  });

  it('every tool page says something, not just a title', () => {
    const thin = GUIDE_PAGES.filter((p) => p.section !== 'Guide' && p.body.trim().length < MIN_BODY).map((p) => p.id);
    expect(thin).toEqual([]);
  });

  it('there is no page for a tool that is not on a toolbar', () => {
    const partIds = new Set(partTools().map((t) => t.id));
    const groupIds = new Set<string>(TOOL_GROUPS.map((g) => g.id));
    const stray = GUIDE_PAGES.filter((p) => p.id.startsWith('tools/part/') && !partIds.has(p.id.slice('tools/part/'.length)));
    const strayS = GUIDE_PAGES.filter((p) => p.id.startsWith('tools/sketch/') && !groupIds.has(p.id.slice('tools/sketch/'.length)));
    expect([...stray, ...strayS].map((p) => p.id)).toEqual([]);
  });
});

describe('split tools name every method on their page', () => {
  it('each part method is named on its tool page', () => {
    const missing: string[] = [];
    for (const t of partTools()) {
      const page = pageById(`tools/part/${t.id}`);
      for (const m of t.methods ?? []) {
        if (!page || !page.body.toLowerCase().includes(m.label.toLowerCase())) missing.push(`${t.id}: ${m.label}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('each sketch method is named on its group page', () => {
    const missing: string[] = [];
    for (const info of TOOL_CATALOG) {
      const page = pageById(`tools/sketch/${info.group}`);
      if (!page || !page.body.toLowerCase().includes(info.label.toLowerCase())) missing.push(`${info.group}: ${info.label}`);
    }
    expect(missing).toEqual([]);
  });
});

describe('the pages', () => {
  it('have a title, and no placeholder left unfilled', () => {
    for (const p of GUIDE_PAGES) {
      expect(p.title.trim().length, p.id).toBeGreaterThan(0);
      expect(p.body.includes('{{'), p.id).toBe(false);
    }
  });

  it('never write the product name out: pages use {{product}}, filled from the central config', () => {
    const raw = import.meta.glob('./content/**/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const typed = Object.entries(raw)
      .filter(([, source]) => source.includes(PRODUCT_NAME))
      .map(([path]) => path);
    expect(typed).toEqual([]);
    expect(Object.values(raw).some((source) => source.includes('{{product}}'))).toBe(true);
  });

  it('call nothing "coming" that has a tool on the toolbar: threads are in this version', () => {
    expect(pageById('pages/11-threads')).toMatchObject({ coming: false });
    expect(GUIDE_PAGES.filter((p) => p.coming).map((p) => p.id)).toEqual([]);
  });

  it('describe the assistant as it is: it reads and changes the open part', () => {
    const page = pageById('pages/14-assistant');
    expect(page?.body).toMatch(/one undo step/);
    expect(page?.body).toMatch(/Claude Code/);
    expect(GUIDE_PAGES.filter((p) => /cannot see (or change )?your part/i.test(p.body)).map((p) => p.id)).toEqual([]);
  });

  it('keep the guide pages in order, with the Guide first', () => {
    const order = sortPages(GUIDE_PAGES).map((p) => p.section);
    expect(order[0]).toBe('Guide');
    expect(order.indexOf('Part tools')).toBeGreaterThan(order.lastIndexOf('Guide'));
    expect(order.indexOf('Sketch tools')).toBeGreaterThan(order.lastIndexOf('Part tools'));
  });
});

describe('parsing', () => {
  it('reads the settings block, then the title, then the text', () => {
    const src = '---\norder: 7\nstatus: coming\n---\n# Threads\n\nSoon, for {{product}}.\n';
    const { meta, rest } = parseFrontMatter(src);
    expect(meta).toEqual({ order: '7', status: 'coming' });
    expect(rest.startsWith('# Threads')).toBe(true);
    const page = parsePage('pages/x', src, 'Test Product');
    expect(page).toMatchObject({ title: 'Threads', order: 7, coming: true, section: 'Guide' });
    expect(page.body.trim()).toBe('Soon, for Test Product.');
  });

  it('takes the section from the page id', () => {
    expect(parsePage('tools/part/extrude', '# Extrude\n\nText here that is long enough.').section).toBe('Part tools');
    expect(parsePage('tools/sketch/line', '# Line\n\nText here that is long enough.').section).toBe('Sketch tools');
  });

  it('refuses a page with no title', () => {
    expect(() => parsePage('pages/none', 'Just text, no heading.')).toThrow(/no "# " title/);
  });

  it('builds ids from file paths', () => {
    expect(pageIdOf('./content/tools/part/extrude.md')).toBe('tools/part/extrude');
    expect(pageIdOf('./content/pages/01-welcome.md')).toBe('pages/01-welcome');
  });
});

describe('search', () => {
  it('finds a tool by its name', () => {
    expect(searchPages('extrude').map((p) => p.id)).toContain('tools/part/extrude');
  });

  it('finds a tool by a word from its text, such as bevel or cut', () => {
    expect(searchPages('bevel').map((p) => p.id)).toContain('tools/part/chamfer');
  });

  it('needs every word, ignores case, and ignores spaces at the ends', () => {
    const ids = searchPages('  SKETCH   counter ').map((p) => p.id);
    expect(ids).toContain('tools/part/hole');
    expect(searchPages('zzqqxx')).toEqual([]);
  });

  it('shows nothing for an empty query, so the list of sections shows instead', () => {
    expect(searchPages('   ')).toEqual([]);
  });
});
