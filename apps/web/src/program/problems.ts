// The problems of a program for the pane: errors of the text while it is typed, and errors of the build once it is applied.

import { compileProgram, positionOf, type Diag, type ModelDocument } from '@cad/document';
import { stepDiag } from '@cad/engine';
import type { ModellingState } from '../modelling/modelling-controller';

export interface Problem {
  readonly line: number;
  readonly start: number;
  readonly severity: 'error' | 'warning';
  readonly message: string;
  readonly hint?: string;
}

function problemOf(source: string, d: Diag): Problem {
  return { line: positionOf(source, d.span.start).line, start: d.span.start, severity: d.severity, message: d.message, ...(d.hint ? { hint: d.hint } : {}) };
}

/** Errors and warnings of the text itself. */
export function textProblems(source: string): Problem[] {
  return compileProgram(source).diagnostics.map((d) => problemOf(source, d));
}

const NO_BODIES = { bodies: new Map() };

/** Steps of the open model that did not build, at their line. Only for text that is the open model. */
export function buildProblems(source: string, document: ModelDocument, features: ModellingState['features']): Problem[] {
  const failed = document.features.filter((f) => features[f.id] && features[f.id]?.state !== 'ok');
  if (failed.length === 0) return [];
  const { steps } = compileProgram(source);
  return failed.flatMap((f) => {
    const d = stepDiag(document, { steps }, NO_BODIES, f.id, features[f.id]!);
    return d ? [problemOf(source, d)] : [];
  });
}
