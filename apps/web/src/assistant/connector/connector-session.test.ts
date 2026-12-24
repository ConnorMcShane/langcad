// What an outside assistant may do with the open model: a good version goes in at once, a bad one never does, and work of the user
// in between is never overwritten by an edit that was made for an older model.
import { describe, expect, it } from 'vitest';
import { compileProgram } from '@cad/document';
import { CadWorkbench, type Built } from '@cad/engine';
import { createConnectorSession } from './connector-session';

const GOOD = 'model("Plate")\nparam w = 20 mm\ns = sketch(on: XY) {\n  r = rect(center: (0, 0), size: (w, 10))\n}\nplate = extrude(s, distance: 5 mm)\n';

async function build(source: string): Promise<Built> {
  const compiled = compileProgram(source);
  return { compiled, result: null, meshes: new Map(), report: { ok: compiled.ok, diagnostics: compiled.diagnostics, steps: [], bodies: [], print: [], places: [], parts: [], fit: [], shafts: [], expected: { met: 0, of: 0 } } } as unknown as Built;
}

function setup(options: { refuse?: string; whileBuilding?: () => void } = {}) {
  const model = { source: '', revision: 1, labels: [] as string[] };
  const session = createConnectorSession({
    open: (o) => new CadWorkbench({ build: async (s) => { options.whileBuilding?.(); return build(s); }, source: () => model.source, ...o }),
    revision: () => model.revision,
    async apply(source, label) {
      if (options.refuse) return { ok: false, message: options.refuse };
      model.source = source;
      model.revision++;
      model.labels.push(label);
      return { ok: true, message: '' };
    },
  }, () => 'Claude Code');
  const byHand = (source: string) => {
    model.source = source;
    model.revision++;
  };
  return { model, session, byHand };
}

const said = (a: { content: readonly { type: string; text?: string }[] }) => a.content.map((c) => c.text ?? '').join('\n');

describe('an outside assistant on the open model', () => {
  it('puts every version that builds in the model, each as its own step', async () => {
    const { model, session } = setup();
    expect((await session.run('write_model', { program: GOOD })).applied).toBe(true);
    const second = await session.run('edit_model', { edits: [{ find: 'w = 20 mm', replace: 'w = 30 mm' }] });
    expect(second.applied).toBe(true);
    expect(model.source).toContain('w = 30 mm');
    expect(model.labels).toEqual(['Claude Code: new part', 'Claude Code: change']);
  });
  it('keeps a version with errors away from the model, and lets the next edit correct it', async () => {
    const { model, session } = setup();
    const bad = await session.run('write_model', { program: GOOD.replace('5 mm', 'thick') });
    expect(bad).toMatchObject({ ok: false, applied: false });
    expect(model.source).toBe('');
    expect((await session.run('edit_model', { edits: [{ find: 'thick', replace: '5 mm' }] })).applied).toBe(true);
    expect(model.source).toBe(GOOD);
  });
  it('does not make an edit that was meant for an older model, and shows the model as it is now', async () => {
    const { model, session, byHand } = setup();
    await session.run('write_model', { program: GOOD });
    byHand(GOOD.replace('20 mm', '44 mm'));
    const a = await session.run('edit_model', { edits: [{ find: '5 mm', replace: '9 mm' }] });
    expect(a.applied).toBe(false);
    expect(said(a)).toContain('The user changed the model');
    expect(said(a)).toContain('44 mm');
    expect(model.source).toContain('distance: 5 mm');
    expect((await session.run('edit_model', { edits: [{ find: 'distance: 5 mm', replace: 'distance: 9 mm' }] })).applied).toBe(true);
    expect(model.source).toContain('44 mm');
  });
  it('drops a version when the user changed the model while it was building', async () => {
    let change = () => undefined as void;
    const { model, session, byHand } = setup({ whileBuilding: () => change() });
    change = () => byHand('model("Mine")\n');
    const a = await session.run('write_model', { program: GOOD });
    expect(a.applied).toBe(false);
    expect(model.source).toBe('model("Mine")\n');
  });
  it('says so when the app cannot take the part now', async () => {
    const { session } = setup({ refuse: 'Finish the sketch first.' });
    const a = await session.run('write_model', { program: GOOD });
    expect(a).toMatchObject({ ok: false, applied: false });
    expect(said(a)).toContain('Finish the sketch first.');
  });
  it('has no limit on builds: the outside assistant decides when to stop', async () => {
    const { session } = setup();
    for (let i = 0; i < 20; i++) expect((await session.run('write_model', { program: GOOD.replace('20 mm', `${20 + i} mm`) })).applied).toBe(true);
  });
  it('runs calls that arrive together one after the other', async () => {
    const { model, session } = setup();
    await session.run('write_model', { program: GOOD });
    await Promise.all([
      session.run('edit_model', { edits: [{ find: 'w = 20 mm', replace: 'w = 30 mm' }] }),
      session.run('edit_model', { edits: [{ find: 'distance: 5 mm', replace: 'distance: 7 mm' }] }),
    ]);
    expect(model.source).toContain('w = 30 mm');
    expect(model.source).toContain('distance: 7 mm');
  });
});
