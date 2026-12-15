// Diagnostics shared by the expression language, the graph and the regenerator. Every
// diagnostic has a stable code. A span is a character range in the expression text that
// produced it, so the UI can underline the exact token.

export interface Span {
  readonly start: number;
  readonly end: number;
}

export interface Diagnostic {
  readonly code: string;
  readonly message: string;
  readonly span?: Span;
}

/** A failed edit or an invalid document operation. The code is stable; the message is for people. */
export class EditError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'EditError';
    this.code = code;
  }
}
