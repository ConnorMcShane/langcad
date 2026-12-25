// Field components shared by the feature dialogs: a labelled field with its message, a text field and a dimension field that
// shows its live value. Every dimension takes an expression or a parameter name (see modelling/feature-forms.ts).

import type { ReactNode } from 'react';
import { DIMENSIONLESS, LENGTH, type Dimension } from '@cad/document';
import { checkScalar, envFromValues } from '../../modelling/feature-forms';
import { formatMm } from '../../modelling/length-input';
import { modelling } from '../../modelling/runtime';

export function FieldShell({ id, label, error, children, hint }: { id: string; label: string; error?: string | undefined; children: ReactNode; hint?: string }) {
  return (
    <div className={`dialog-field ${error ? 'has-error' : ''}`}>
      <label htmlFor={id} className="dialog-label">
        {label}
      </label>
      {children}
      {error ? (
        <p className="field-error" id={`${id}-error`} role="alert" data-testid={`${id}-error`}>
          {error}
        </p>
      ) : hint ? (
        <p className="field-hint" id={`${id}-hint`}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function TextField({ label, value, onChange, error, testId }: { label: string; value: string; onChange: (v: string) => void; error?: string | undefined; testId: string }) {
  const id = `${testId}-input`;
  return (
    <FieldShell id={id} label={label} error={error}>
      <input
        id={id}
        type="text"
        className="dialog-input"
        value={value}
        data-testid={testId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
    </FieldShell>
  );
}

/** A dimension field. The live value is shown beside the field: "= 20 mm", or the reason it is not valid. */
export function ScalarField({
  label,
  text,
  dim,
  env,
  error,
  onChange,
  testId,
  mayBeEmpty = false,
}: {
  label: string;
  text: string;
  dim: Dimension;
  env: ReturnType<typeof envFromValues>;
  error?: string | undefined;
  onChange: (v: string) => void;
  testId: string;
  /** Nothing is asked of an empty field. */
  mayBeEmpty?: boolean;
}) {
  const id = `${testId}-input`;
  const check = checkScalar(text, dim, env);
  // A length reads in mm, an angle in degrees, and a plain count as the number itself (a count of 3 is not 3 radians).
  const live = check.ok
    ? dim === LENGTH
      ? `= ${formatMm(check.value)} mm`
      : dim === DIMENSIONLESS
        ? `= ${Number(check.value.toFixed(6))}`
        : `= ${formatMm((check.value * 180) / Math.PI)} deg`
    : null;
  const message = error ?? (check.ok || (mayBeEmpty && text.trim() === '') ? undefined : check.message);
  return (
    <FieldShell id={id} label={label} error={message}>
      <div className="expr-row">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          className="dialog-input"
          value={text}
          data-testid={testId}
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? `${id}-error` : live ? `${id}-live` : undefined}
          onChange={(e) => onChange(e.target.value)}
        />
        {live && !message ? (
          <span className="expr-live" id={`${id}-live`} data-testid={`${testId}-live`}>
            {live}
          </span>
        ) : null}
      </div>
    </FieldShell>
  );
}

export function bodyName(doc: ReturnType<typeof modelling.getState>['document'], bodyId: string): string {
  return doc.features.find((f) => f.id === bodyId)?.name ?? bodyId;
}
