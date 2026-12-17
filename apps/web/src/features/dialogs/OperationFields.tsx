// The Operation fields of a body-making feature: New body, Join, Cut or Intersect, and the body it works on (P7-02 moved
// these out of FeatureDialog so the sweep and loft fields can share them).

import type { BodyOperation, Id } from '@cad/document';
import { modelling } from '../../modelling/runtime';
import { FieldShell, bodyName } from './fields';

export function OperationFields({
  operation,
  target,
  error,
  doc,
  bodies,
  onChange,
}: {
  operation: BodyOperation;
  target: string;
  error?: string | undefined;
  doc: ReturnType<typeof modelling.getState>['document'];
  bodies: ReturnType<typeof modelling.getState>['bodies'];
  onChange: (p: { operation?: BodyOperation; target?: Id | '' }) => void;
}) {
  const ops: { value: BodyOperation; label: string }[] = [
    { value: 'newBody', label: 'New body' },
    { value: 'join', label: 'Join' },
    { value: 'cut', label: 'Cut' },
    { value: 'intersect', label: 'Intersect' },
  ];
  const bodyIds = Object.keys(bodies);
  return (
    <fieldset className="dialog-fieldset">
      <legend>Operation</legend>
      <div className="op-row" role="radiogroup" aria-label="Operation">
        {ops.map((o) => (
          <label key={o.value} className={`op-choice ${operation === o.value ? 'is-selected' : ''}`}>
            <input type="radio" name="operation" value={o.value} checked={operation === o.value} data-testid={`op-${o.value}`} onChange={() => onChange({ operation: o.value })} />
            {o.label}
          </label>
        ))}
      </div>
      {operation !== 'newBody' ? (
        <FieldShell id="target-select" label="Body" error={error}>
          <select id="target-select" className="dialog-input" value={target} data-testid="field-target" onChange={(e) => onChange({ target: e.target.value })}>
            <option value="">Choose a body</option>
            {bodyIds.map((id) => (
              <option key={id} value={id}>
                {bodyName(doc, id)}
              </option>
            ))}
          </select>
        </FieldShell>
      ) : null}
    </fieldset>
  );
}
