// The design loop in the conversation (ADR-019): the model writes a program, reads its errors, corrects them, and the last good
// version goes in the open model once, as one change. The model is scripted; the workbench and its rules are the real ones.
import { describe, expect, it } from 'vitest';
import type { JsonValue, LLMModel } from '@cad/ai';
import { compileProgram } from '@cad/document';
import { CadWorkbench, type Built } from '@cad/engine';
import type { AssistantClient, TurnBody } from '../client/assistant-client';
import type { AssistantCad } from '../cad/assistant-cad';
import { createConversationStore } from './conversation-store';

const MODEL = { id: 'qwen4-35b', displayName: 'Qwen', capabilitySource: 'config', capabilities: { imageInput: false, tools: true } } as unknown as LLMModel;
const GOOD = 'model("Plate")\nparam w = 20 mm\ns = sketch(on: XY) {\n  r = rect(center: (0, 0), size: (w, 10))\n}\nplate = extrude(s, distance: 5 mm)\n';
const BAD = GOOD.replace('distance: 5 mm', 'distance: thick');

type Turn = { text?: string; call?: { name: string; input: JsonValue } };

/** Builds without a kernel: a program that compiles is a good one. */
async function build(source: string): Promise<Built> {
  const compiled = compileProgram(source);
  // A step called 'miss' stands for one that the kernel cannot build.
  const miss = compiled.ok && source.includes('miss = ');
  if (miss) {
    const steps = [{ id: 'plate', kind: 'extrude', state: 'ok' }, { id: 'miss', kind: 'extrude', state: 'error' }];
    const diagnostics = [{ severity: 'error', code: 'CUT_MISSES_BODY', message: 'it removes nothing', span: { start: 0, end: 0 } }];
    const body = { id: 'plate', name: 'Plate', visible: true, min: [0, 0, 0], max: [20, 10, 5], faces: 6, edges: 12, flat: [], round: [] };
    return { compiled, result: null, meshes: new Map(), report: { ok: false, diagnostics, steps, bodies: [body], print: [], places: [], parts: [], fit: [], shafts: [], expected: { met: 0, of: 0 } } } as unknown as Built;
  }
  return { compiled, result: null, meshes: new Map(), report: { ok: compiled.ok, diagnostics: compiled.diagnostics, steps: [], bodies: [], print: [], places: [], parts: [], fit: [], shafts: [], expected: { met: 0, of: 0 } } } as unknown as Built;
}

function setup(turns: Turn[], hooks: { onTurn?: (n: number) => void; open?: string } = {}) {
  const bodies: TurnBody[] = [];
  const applied: string[] = [];
  let revision = 1;
  const cad: AssistantCad = {
    tools: (o) => CadWorkbench.tools(o),
    open: () => new CadWorkbench({ build, source: () => hooks.open ?? '' }),
    revision: () => revision,
    async apply(source) {
      applied.push(source);
      revision++;
      return { ok: true, message: '' };
    },
  };
  const client = {
    baseUrl: '',
    health: async () => ({ status: 'ok', llama: { status: 'ready' }, keys: { anthropic: 'none', openai: 'none' } }),
    providers: async () => [{ id: 'llamacpp', displayName: 'Local', available: true }],
    models: async () => [MODEL],
    localStatus: async () => ({ state: { status: 'ready', modelId: MODEL.id, port: 1 }, models: [] }),
    cancelTurn: async () => true,
    streamTurn: async (body: TurnBody, o: { onFrame: (f: unknown) => void }) => {
      bodies.push(structuredClone(body));
      const n = bodies.length;
      hooks.onTurn?.(n);
      const turn = turns[Math.min(n, turns.length) - 1]!;
      o.onFrame({ type: 'start', model: body.model });
      if (turn.text) o.onFrame({ type: 'text_delta', index: 0, text: turn.text });
      if (turn.call) {
        o.onFrame({ type: 'tool_call_start', index: 1, callId: `c${n}`, name: turn.call.name });
        o.onFrame({ type: 'tool_call_end', index: 1, callId: `c${n}`, args: { ok: true, input: turn.call.input } });
      }
      o.onFrame({ type: 'finish', reason: turn.call ? 'tool_use' : 'stop' });
      return { type: 'end', requestId: body.requestId, status: 'ok', events: 3 };
    },
  } as unknown as AssistantClient;
  const store = createConversationStore({ client, cad, pollMs: 1 });
  const ask = async (text: string) => {
    await store.getState().refresh();
    store.getState().setDraft(text);
    await store.getState().send();
    return store.getState().messages.at(-1)!;
  };
  return { store, bodies, applied, ask, touch: () => revision++ };
}

describe('design loop', () => {
  it('sends the errors back, takes the correction, and applies the good program once', async () => {
    const t = setup([
      { text: 'I will make a plate.', call: { name: 'write_model', input: { program: BAD } } },
      { call: { name: 'edit_model', input: { edits: [{ find: 'distance: thick', replace: 'distance: 5 mm' }] } } },
      { text: 'The plate is 20 x 10 x 5 mm.' },
    ]);
    const reply = await t.ask('Make a plate');
    expect(t.bodies).toHaveLength(3);
    const seen = JSON.stringify(t.bodies[1]!.messages.at(-1));
    expect(seen).toMatch(/NOT BUILT: 1 error/);
    expect(seen).toMatch(/line 6/);
    expect(seen).toContain('thick');
    expect(t.applied).toEqual([GOOD]);
    expect(reply.status).toBe('complete');
    expect(reply.text).toBe('I will make a plate.\n\nThe plate is 20 x 10 x 5 mm.');
    expect(reply.steps?.map((s) => [s.label, s.state])).toEqual([
      ['Wrote the part', 'problem'],
      ['Changed the part', 'ok'],
    ]);
    expect(reply.notices.join()).toMatch(/Undo takes it back/);
  });

  it('changes nothing when no version built, and ends a task that repeats the same errors', async () => {
    const t = setup([{ call: { name: 'write_model', input: { program: BAD } } }]);
    const reply = await t.ask('Make a plate');
    expect(t.applied).toEqual([]);
    expect(t.bodies.length).toBeLessThan(10);
    expect(reply.notices.join()).toMatch(/same errors came back/);
    expect(reply.notices.join()).toMatch(/model was not changed/);
  });

  it('offers a part of which one step failed, and changes nothing until the person agrees', async () => {
    const half = `${GOOD}far = sketch(on: XY) {\n  c = circle(center: (90, 0), diameter: 4 mm)\n}\nmiss = extrude(far, distance: 5 mm, cut: plate)\n`;
    const t = setup([{ call: { name: 'write_model', input: { program: half } } }]);
    await t.ask('Make a plate');
    expect(t.applied).toEqual([]);
    expect(t.store.getState().pendingCadAction).toMatchObject({ unfinished: true, summary: expect.stringMatching(/One step does not work yet: miss/) });
    await t.store.getState().confirmCadAction();
    expect(t.applied).toEqual([half]);
  });

  it('does not accept a claim of success on top of a failing build', async () => {
    const t = setup([
      { call: { name: 'write_model', input: { program: BAD } } },
      { text: 'All done, the plate is perfect.' },
      { call: { name: 'edit_model', input: { edits: [{ find: 'distance:  thick', replace: 'distance: 5 mm' }] } } },
      { text: 'Now it is built.' },
    ]);
    const reply = await t.ask('Make a plate');
    expect(JSON.stringify(t.bodies[2]!.messages.at(-1))).toMatch(/not finished.*thick/);
    expect(reply.text).toBe('Now it is built.');
    expect(t.applied).toEqual([GOOD]);
  });

  it('builds a program that the model wrote in its reply instead of calling the tool', async () => {
    const t = setup([{ text: `Here is the plate:\n\n\`\`\`\n${GOOD}\`\`\`\n` }, { text: `Done:\n\`\`\`\n${GOOD}\`\`\`` }]);
    const reply = await t.ask('Make a plate');
    expect(t.bodies).toHaveLength(2);
    expect(reply.steps).toHaveLength(1);
    expect(reply.text).toMatch(/^Done:/);
    expect(t.applied).toEqual([GOOD]);
  });

  it('asks first when the model changed while the assistant worked', async () => {
    const t = setup([{ call: { name: 'write_model', input: { program: GOOD } } }, { text: 'Done.' }], { onTurn: (n) => n === 2 && t.touch() });
    await t.ask('Make a plate');
    expect(t.applied).toEqual([]);
    expect(t.store.getState().pendingCadAction?.summary).toMatch(/model changed while/);
    await t.store.getState().confirmCadAction();
    expect(t.applied).toEqual([GOOD]);
    expect(t.store.getState().pendingCadAction).toBeUndefined();
  });

  it('a stop by the user leaves the model as it was', async () => {
    const t = setup([{ call: { name: 'write_model', input: { program: GOOD } } }, { text: 'Done.' }], { onTurn: (n) => n === 2 && t.store.getState().stop() });
    await t.ask('Make a plate');
    expect(t.applied).toEqual([]);
  });

  it('a question without a build changes nothing', async () => {
    const t = setup([{ call: { name: 'read_model', input: {} } }, { text: 'It is empty.' }]);
    const reply = await t.ask('What is this?');
    expect(t.applied).toEqual([]);
    expect(reply.notices).toEqual([]);
  });

  it('tells a local model which part is open, with the request', async () => {
    const t = setup([{ text: 'It is 20 mm wide.' }], { open: GOOD });
    await t.ask('How wide is it?');
    const sent = JSON.stringify(t.bodies[0]!.messages);
    expect(sent).toContain('A part is open in the app');
    expect(sent).toContain('param w = 20 mm');
    // It cannot read pictures, so it is not offered the tool that shows them.
    expect(JSON.stringify(t.bodies[0]!.tools)).toContain('edit_model');
    expect(JSON.stringify(t.bodies[0]!.tools)).not.toContain('view_model');
    // The conversation on the screen keeps the user's own words only.
    expect(JSON.stringify(t.store.getState().messages)).not.toContain('A part is open');
  });

  it('does not let a change stand that was only spoken of', async () => {
    const t = setup([{ text: 'Done, the plate is now 8 mm thick.' }, { call: { name: 'edit_model', input: { edits: [{ find: 'distance: 5 mm', replace: 'distance: 8 mm' }] } } }, { text: 'It is 8 mm thick.' }], { open: GOOD });
    const reply = await t.ask('Make it 8 mm thick');
    expect(JSON.stringify(t.bodies[1]!.messages.at(-1))).toContain('You called no tool that changes the part');
    expect(reply.text).toBe('It is 8 mm thick.');
    expect(t.applied).toEqual([GOOD.replace('distance: 5 mm', 'distance: 8 mm')]);
  });

  it('says that nothing changed when the assistant insists, and tells it so with the next message', async () => {
    const t = setup([{ text: 'Done, the plate is now 8 mm thick.' }], { open: GOOD });
    const reply = await t.ask('Make it 8 mm thick');
    expect(t.bodies).toHaveLength(2);
    expect(reply.notices).toEqual(['The model was not changed: the assistant made no change.']);
    await t.ask('And the hole?');
    expect(JSON.stringify(t.bodies[2]!.messages)).toContain('(From the app, about your last reply: The model was not changed');
  });

  it('says so when the last change was refused after a good one, and takes an honest answer', async () => {
    const t = setup([
      { call: { name: 'write_model', input: { program: GOOD } } },
      { call: { name: 'edit_model', input: { edits: [{ find: 'nowhere', replace: 'x' }] } } },
      { text: 'Done, with a hole.' },
      { text: 'The plate has no hole.' },
    ]);
    const reply = await t.ask('Make a plate with a hole');
    expect(t.bodies).toHaveLength(4);
    expect(reply.text).toBe('The plate has no hole.');
    expect(t.applied).toEqual([GOOD]);
    expect(reply.notices.join()).toContain('could not be made in full');
  });

  it('says what became of a version that waited for an answer', async () => {
    const run = async () => {
      const t = setup([{ call: { name: 'write_model', input: { program: GOOD } } }, { text: 'Done.' }], { onTurn: (n) => n === 2 && t.touch() });
      const reply = await t.ask('Make a plate');
      expect(reply.notices).toEqual(['The model was not changed yet: the new version waits for your answer.']);
      return t;
    };
    const [yes, no] = [await run(), await run()];
    await yes.store.getState().confirmCadAction();
    expect(yes.store.getState().messages.at(-1)!.notices).toEqual(['The model was updated. Undo takes it back.']);
    no.store.getState().rejectCadAction();
    expect(no.store.getState().messages.at(-1)!.notices).toEqual(['The model was not changed: you kept it as it was.']);
  });
});
