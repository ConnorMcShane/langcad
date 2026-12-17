// The fields of a Combine dialog (P5-02): the operation, the main body, the tool bodies and whether the tools are kept.
// The bodies are chosen two ways: a click on a body in the view (the first is the main body, later ones are tools, and a
// tool clicked again is taken back out), or a tick in the list of bodies. Both write the same draft.

import { Fragment, useEffect } from 'react';
import type { ModelDocument } from '@cad/document';
import { COMBINE_OPS, combineSummary, pickBody, type CombineDraft, type CombineOp } from '../../modelling/combine-forms';
import type { FieldErrors } from '../../modelling/feature-forms';
import { useWorkspace, workspaceStore } from '../../state/workspace-store';
import { FieldShell, bodyName } from './fields';

interface CombineProps {
  readonly draft: CombineDraft;
  readonly update: (p: Partial<CombineDraft>) => void;
  readonly errors: FieldErrors;
  readonly issue: string | null;
  readonly doc: ModelDocument;
  readonly bodies: Readonly<Record<string, unknown>>;
  /** Called once there is a main body and a tool, so the dialog shows its result. */
  readonly onChoose: () => void;
}

export function CombineFields({ draft, update, errors, issue, doc, bodies, onChoose }: CombineProps) {
  const picks = useWorkspace((s) => s.dialogPicks);

  // A face picked in the view names its body. The picks are taken here and cleared, so each click is counted once.
  useEffect(() => {
    const faces = picks.filter((p) => p.kind === 'face');
    if (faces.length === 0) return;
    let next = draft;
    for (const p of faces) next = pickBody(next, p.bodyId);
    workspaceStore.getState().setDialogPicks([]);
    if (next.target !== draft.target || next.tools !== draft.tools) {
      update({ target: next.target, tools: next.tools });
      if (next.target !== '' && next.tools.length > 0) onChoose();
    }
    // The draft is read as it is when the picks arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picks]);

  const ids = Object.keys(bodies);
  const opLabel = COMBINE_OPS.find((o) => o.op === draft.op)?.label ?? 'Join';
  const targetError = errors.target ?? issue ?? undefined;
  const toolError = errors.tools;
  // The dialog shows its result once it has a main body and a tool: until then the view stays on the input, so the next
  // click in the view can still pick a tool.
  const chooseMain = (id: string) => {
    const tools = draft.tools.filter((t) => t !== id);
    update({ target: id, tools });
    if (tools.length > 0) onChoose();
  };
  const toggleTool = (id: string, on: boolean) => {
    if (id === draft.target) return;
    const tools = on ? [...draft.tools, id] : draft.tools.filter((t) => t !== id);
    update({ tools });
    if (draft.target !== '' && tools.length > 0) onChoose();
  };
  return (
    <>
      <FieldShell id="combine-op" label="Operation">
        <select id="combine-op" className="dialog-input" value={draft.op} data-testid="field-combine-op" onChange={(e) => update({ op: e.target.value as CombineOp })}>
          {COMBINE_OPS.map((o) => (
            <option key={o.op} value={o.op}>
              {o.label}
            </option>
          ))}
        </select>
      </FieldShell>
      <fieldset className="dialog-fieldset" aria-describedby={targetError ? 'combine-target-error' : undefined}>
        <legend>Main body</legend>
        <p className="field-hint" data-testid="combine-hint">
          Click bodies in the view: the first is the main body, the others are tools. Or tick them below.
        </p>
        {ids.length === 0 ? (
          <p className="field-hint" data-testid="combine-no-bodies">
            There are no bodies yet. Extrude a sketch first.
          </p>
        ) : (
          <div className="combine-grid" role="group" aria-label="Bodies">
            <span className="combine-head">Body</span>
            <span className="combine-head">Main</span>
            <span className="combine-head">Tool</span>
            {ids.map((id) => {
              const name = bodyName(doc, id);
              return (
                <Fragment key={id}>
                  <span className="combine-name" title={name}>{name}</span>
                  <input
                    type="radio"
                    className="combine-pick"
                    name="combine-main"
                    aria-label={`${name} is the main body`}
                    checked={draft.target === id}
                    onChange={() => chooseMain(id)}
                    data-testid={`combine-main-${id}`}
                  />
                  <input
                    type="checkbox"
                    className="combine-pick"
                    aria-label={`${name} is a tool body`}
                    checked={draft.tools.includes(id)}
                    disabled={draft.target === id}
                    onChange={(e) => toggleTool(id, e.target.checked)}
                    data-testid={`combine-tool-${id}`}
                  />
                </Fragment>
              );
            })}
          </div>
        )}
        {targetError ? (
          <p className="field-error" id="combine-target-error" role="alert" data-testid="combine-target-error">
            {targetError}
          </p>
        ) : null}
        {toolError ? (
          <p className="field-error" role="alert" data-testid="combine-tools-error">
            {toolError}
          </p>
        ) : null}
      </fieldset>
      <fieldset className="dialog-fieldset">
        <legend>Result</legend>
        <p className="field-hint" data-testid="combine-summary">
          {draft.target === '' ? `${opLabel} needs a main body.` : combineSummary(draft.op, draft.tools.length, bodyName(doc, draft.target))}
        </p>
        <label className="check-row">
          <input type="checkbox" checked={draft.keep} data-testid="field-keep-tools" onChange={(e) => update({ keep: e.target.checked })} />
          Keep the tool bodies
        </label>
      </fieldset>
    </>
  );
}
