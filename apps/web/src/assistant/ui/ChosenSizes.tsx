// The sizes of the last design that were not in the message, to correct at once. The part is rebuilt without the assistant.

import { useState } from 'react';
import { useStore } from 'zustand';
import type { ChosenSize } from '@cad/engine';
import { modelling } from '../../modelling/runtime';

const MOST = 8;

export function ChosenSizes({ sizes, fromPicture }: { sizes: readonly ChosenSize[]; fromPicture: boolean }) {
  const parameters = useStore(modelling.store, (s) => s.document.parameters);
  // A size that was renamed or taken out since is no longer in the list.
  const rows = sizes.flatMap((s) => parameters.filter((p) => p.name === s.name));
  if (rows.length === 0) return null;
  return (
    <section className="assistant-sizes" aria-label="Sizes to check" data-testid="chosen-sizes">
      <p>{fromPicture ? 'Not in your message, so read from the picture or chosen. Correct them here:' : 'Not in your message, so the assistant chose them. Correct them here:'}</p>
      <ul>
        {rows.slice(0, MOST).map((p) => (
          <SizeRow key={`${p.id} ${p.expr}`} id={p.id} name={p.name} expr={p.expr} />
        ))}
      </ul>
      {rows.length > MOST ? <p>{rows.length - MOST} more under Parameters.</p> : null}
    </section>
  );
}

function SizeRow({ id, name, expr }: { id: string; name: string; expr: string }) {
  const [text, setText] = useState(expr);
  const [problem, setProblem] = useState('');
  const keep = async (): Promise<void> => {
    if (text.trim() === expr || text.trim() === '') return setText(expr);
    // A plain number keeps the unit it had.
    const unit = /[a-z]+$/.exec(expr)?.[0];
    const r = await modelling.setParameterExpression(id, unit && /^\s*[\d.]+\s*$/.test(text) ? `${text.trim()} ${unit}` : text.trim());
    setProblem(r.ok ? '' : r.message);
  };
  return (
    <li>
      <label>
        <span>{name.replaceAll('_', ' ')}</span>
        <input
          value={text}
          aria-invalid={problem !== ''}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void keep()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
      </label>
      {problem ? <span role="alert">{problem}</span> : null}
    </li>
  );
}
