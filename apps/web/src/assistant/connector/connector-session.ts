// Work of an outside assistant on the open model (ADR-021). It uses the same bench as the assistant in the app. The difference is
// when the model changes: an outside assistant never says that it has finished, so every version that builds without errors goes into
// the model at once, each as one undo step.

import type { CadWorkbench, ToolAnswer } from '@cad/engine';
import type { JsonValue, ToolResultPart } from '@cad/ai';
import type { AssistantCad } from '../cad/assistant-cad';

/** Content as the Model Context Protocol writes it. */
export type McpContent = { readonly type: 'text'; readonly text: string } | { readonly type: 'image'; readonly data: string; readonly mimeType: string };

export interface SessionAnswer {
  readonly ok: boolean;
  readonly content: McpContent[];
  /** The model on the screen changed. */
  readonly applied: boolean;
}

export interface ConnectorSession {
  /** One call at a time: every build works on the same draft. */
  run(name: string, input: JsonValue): Promise<SessionAnswer>;
}

const CHANGES = new Set(['write_model', 'edit_model']);

function toMcp(part: ToolResultPart): McpContent[] {
  if (part.type === 'text') return [{ type: 'text', text: part.text }];
  return part.source.kind === 'base64' ? [{ type: 'image', data: part.source.data, mimeType: part.source.mediaType }] : [];
}

export function createConnectorSession(cad: Pick<AssistantCad, 'open' | 'revision' | 'apply'>, who: () => string): ConnectorSession {
  let bench: CadWorkbench | null = null;
  let revision = -1;
  let queue: Promise<unknown> = Promise.resolve();

  async function run(name: string, input: JsonValue): Promise<SessionAnswer> {
    const moved = bench !== null && cad.revision() !== revision;
    if (bench === null || moved) {
      // The user worked on the model since the last call, or opened another one. Their version is the one to go on from.
      bench = cad.open({ maxBuilds: Number.POSITIVE_INFINITY });
      revision = cad.revision();
      if (moved && name === 'edit_model') {
        const now: ToolAnswer = await bench.run('read_model', {}, true);
        return { ok: false, applied: false, content: [{ type: 'text', text: 'The user changed the model since your last call, so this edit was not made. This is the model now. Make the edit again if it is still right.' }, ...now.content.flatMap(toMcp)] };
      }
    }
    const answer = await bench.run(name, input, true);
    const content = answer.content.flatMap(toMcp);
    if (!answer.ok || !CHANGES.has(name)) return { ok: answer.ok, applied: false, content };
    if (cad.revision() !== revision) {
      bench = null;
      return { ok: false, applied: false, content: [{ type: 'text', text: 'The user changed the model while this was building, so it was not applied. Read the model before you go on.' }] };
    }
    const result = await cad.apply(bench.program, `${who()}: ${name === 'write_model' ? 'new part' : 'change'}`);
    revision = cad.revision();
    if (!result.ok) return { ok: false, applied: false, content: [{ type: 'text', text: `It built, but the app could not show it yet: ${result.message}` }, ...content] };
    return { ok: true, applied: true, content: [...content, { type: 'text', text: 'The part is now in the app. The user can undo it.' }] };
  }

  return {
    run(name, input) {
      const work = queue.then(() => run(name, input));
      queue = work.catch(() => undefined);
      return work;
    },
  };
}
