// What the assistant did for a reply, and the newest picture it looked at. Earlier pictures open from their line.

import { useState } from 'react';
import { foldSteps } from '../cad/steps';
import type { CadStep } from '../domain/model';

const MARK: Record<CadStep['state'], string> = { running: '…', ok: '✓', problem: '!' };

export function Steps({ steps }: { steps: readonly CadStep[] }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const shown = steps.find((s) => s.id === chosen && s.picture) ?? [...steps].reverse().find((s) => s.picture);
  return (
    <div className="assistant-steps" data-testid="assistant-steps">
      <ol>
        {foldSteps(steps).map((s) => (
          <li key={s.id} className={`is-${s.state}`}>
            <span className="assistant-step-mark" aria-hidden="true">
              {MARK[s.state]}
            </span>
            {s.picture ? (
              <button type="button" className="assistant-step-link" aria-pressed={s.id === shown?.id} onClick={() => setChosen(s.id)}>
                {s.label}
              </button>
            ) : (
              <span>{s.times > 1 ? `${s.label} (${s.times} times)` : s.label}</span>
            )}
            {s.detail ? <span className="assistant-step-detail">{s.detail}</span> : null}
          </li>
        ))}
      </ol>
      {shown?.picture ? <img src={shown.picture} alt="The part from six sides, as the assistant saw it" /> : null}
    </div>
  );
}
