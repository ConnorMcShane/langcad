// The material and the colour of a part, in the Properties panel. A choice writes one look(...) line into the program, so it is saved
// with the model and one undo takes it back.
import { useStore } from 'zustand';
import { COLOURS, compileProgram, MATERIALS, withLook, type Look } from '@cad/document';
import { modelling } from '../../modelling/runtime';
import { workspaceStore } from '../../state/workspace-store';
import './part-look.css';

async function change(bodyId: string, to: Look): Promise<void> {
  const source = modelling.programSource();
  const { material, color, bought } = { ...compileProgram(source).looks.get(bodyId), ...to };
  const r = await modelling.applyProgram(withLook(source, bodyId, { ...(material ? { material } : {}), ...(color ? { color } : {}), ...(bought ? { bought } : {}) }), 'Change the look of a part', 'user');
  if (!r.ok) workspaceStore.getState().showNotice('The look could not be changed. Fix the errors in the program first.');
}

export function PartLook({ bodyId, name }: { bodyId: string; name: string }) {
  const look = useStore(modelling.store, (s) => s.looks.get(bodyId));
  const standard = useStore(modelling.store, (s) => s.document.features.some((f) => f.id === bodyId && f.kind === 'standardPart'));
  const color = look?.color;
  return (
    <section className="part-look" aria-label={`Look of ${name}`}>
      {standard ? null : (
        <label className="part-look-material">
          <span>Material</span>
          <select className="dialog-input" data-testid="part-material" value={look?.material ?? ''} onChange={(e) => void change(bodyId, { material: e.target.value })}>
            <option value="">Not chosen</option>
            {Object.entries(MATERIALS).map(([id, m]) => (
              <option key={id} value={id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="part-look-colours" role="group" aria-label="Colour">
        <button type="button" className="part-swatch is-none" aria-label="No colour of its own" title="No colour of its own" aria-pressed={color === undefined} data-testid="part-colour-none" onClick={() => void change(bodyId, { color: '' })} />
        {Object.entries(COLOURS).map(([id, hex]) => (
          <button key={id} type="button" className="part-swatch" style={{ background: hex }} aria-label={id} title={id} aria-pressed={color === hex} data-testid={`part-colour-${id}`} onClick={() => void change(bodyId, { color: hex })} />
        ))}
      </div>
      {standard ? null : (
        <label className="part-look-bought" title="It goes on the list to buy, and is left out of the print files and the drawings">
          <input type="checkbox" checked={look?.bought !== undefined} data-testid="part-bought" onChange={(e) => void change(bodyId, { bought: e.target.checked ? name : '' })} />
          Bought, or I have it already
        </label>
      )}
    </section>
  );
}
