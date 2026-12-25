// What the assistant may do with the open model (ADR-019). It works on a draft in its own build bench, and hands over one finished
// program. The open model changes only through applyProgram, the same call the Program pane uses, so it is one undo step.

import { aboutPrinter, CadWorkbench, type Built } from '@cad/engine';
import type { ToolDef } from '@cad/ai';
import { ownPartsStore } from '../../library/own-parts';
import { printSettingsStore } from '../../print-check/print-settings';
import { printerFor } from '../../print-check/printers';
import type { ModellingController } from '../../modelling/modelling-controller';

export interface AssistantCad {
  tools(options?: { readonly images?: boolean; readonly recipes?: boolean }): readonly ToolDef[];
  /** A fresh bench on the model as it is now, for one task. */
  open(options?: { readonly maxBuilds?: number }): CadWorkbench;
  /** What a model should know of the person's workshop: the printer and its filament. */
  workshop?(): string;
  /** Rises with every change of the open model. */
  revision(): number;
  apply(source: string, label: string): Promise<{ readonly ok: boolean; readonly message: string }>;
}

const printer = () => printerFor(printSettingsStore.getState().settings);

export function createAssistantCad(modelling: ModellingController, build: (source: string) => Promise<Built>): AssistantCad {
  return {
    tools: (options) => CadWorkbench.tools(options),
    open: (options) => new CadWorkbench({ build, source: () => modelling.programSource(), ownParts: () => ownPartsStore.getState().parts, printer, ...options }),
    workshop: () => aboutPrinter(printer()),
    revision: () => modelling.getState().revision,
    async apply(source, label) {
      const r = await modelling.applyProgram(source, label, 'ai');
      return r.ok ? { ok: true, message: '' } : { ok: false, message: r.message };
    },
  };
}
