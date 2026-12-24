// How the work of the assistant reads in the conversation: one short line for each tool call.

import type { DesignCall, ToolAnswer } from '@cad/engine';
import type { CadStep } from '../domain/model';

const LABELS: Record<string, string> = {
  read_model: 'Read the model',
  write_model: 'Wrote the part',
  edit_model: 'Changed the part',
  view_model: 'Looked at the part',
  language_reference: 'Looked up the language',
  find_part: 'Looked in the parts library',
  printing_guide: 'Looked up how to design for printing',
  recipe: 'Looked up a recipe',
};

export function stepLabel(tool: string): string {
  return LABELS[tool] ?? tool;
}

export function stepResult(answer: ToolAnswer, call?: Pick<DesignCall, 'name' | 'input'>): Pick<CadStep, 'state' | 'detail' | 'picture'> {
  const text = answer.content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
  const image = answer.content.find((p) => p.type === 'image');
  const errors = /NOT BUILT: (\d+ errors?)/.exec(text)?.[1];
  const input = call?.input as { name?: unknown } | null | undefined;
  const lookedUp = typeof input?.name === 'string' && ['language_reference', 'find_part', 'printing_guide', 'recipe'].includes(call?.name ?? '') ? input.name.slice(0, 60) : undefined;
  const detail = answer.ok ? lookedUp : errors ? `${errors} to correct` : text.split('\n')[0]?.slice(0, 140);
  return {
    state: answer.ok ? 'ok' : 'problem',
    ...(detail ? { detail } : {}),
    ...(image?.type === 'image' && image.source.kind === 'base64' ? { picture: `data:${image.source.mediaType};base64,${image.source.data}` } : {}),
  };
}

/** Steps of one kind in a row read as one line, such as look-ups. A step with a picture or a problem keeps its own line. */
export function foldSteps(steps: readonly CadStep[]): (CadStep & { times: number })[] {
  const out: (CadStep & { times: number })[] = [];
  for (const s of steps) {
    const last = out.at(-1);
    if (last && last.label === s.label && last.state === 'ok' && s.state === 'ok' && !last.picture && !s.picture) {
      const detail = [...new Set([last.detail, s.detail].flatMap((d) => d?.split(', ') ?? []))].join(', ');
      out[out.length - 1] = { ...last, times: last.times + 1, ...(detail ? { detail } : {}) };
    } else out.push({ ...s, times: 1 });
  }
  return out;
}
