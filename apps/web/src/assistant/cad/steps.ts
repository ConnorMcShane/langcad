// How the work of the assistant reads in the conversation: one short line for each tool call.

import type { ToolAnswer } from '@cad/engine';
import type { CadStep } from '../domain/model';

const LABELS: Record<string, string> = {
  read_model: 'Read the model',
  write_model: 'Wrote the part',
  edit_model: 'Changed the part',
  view_model: 'Looked at the part',
  language_reference: 'Looked up the language',
  recipe: 'Looked up a recipe',
};

export function stepLabel(tool: string): string {
  return LABELS[tool] ?? tool;
}

export function stepResult(answer: ToolAnswer): Pick<CadStep, 'state' | 'detail' | 'picture'> {
  const text = answer.content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
  const image = answer.content.find((p) => p.type === 'image');
  const errors = /NOT BUILT: (\d+ errors?)/.exec(text)?.[1];
  const detail = answer.ok ? undefined : errors ? `${errors} to correct` : text.split('\n')[0]?.slice(0, 140);
  return {
    state: answer.ok ? 'ok' : 'problem',
    ...(detail ? { detail } : {}),
    ...(image?.type === 'image' && image.source.kind === 'base64' ? { picture: `data:${image.source.mediaType};base64,${image.source.data}` } : {}),
  };
}
