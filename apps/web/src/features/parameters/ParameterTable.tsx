// The parameter table of the left panel: every named value on one line, its expression, its value when that differs,
// and who uses it. Names, expressions and deletion go through the controller, which refuses in words. An expression is
// checked here first, with the document's parser, so the error sits under the row before anything changes.

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { parameterUsage, type Id, type ModelDocument, type Parameter, type ParamKind, type Value } from '@cad/document';
import { modelling } from '../../modelling/runtime';
import { checkScalar, dimensionOfKind, envFromValues } from '../../modelling/feature-forms';
import { formatMm } from '../../modelling/length-input';
import { nodeName } from '../../modelling/feature-model';
import { useWorkspace, workspaceStore } from '../../state/workspace-store';
import { ContextMenu } from '../../ui/ContextMenu';
import { Icon } from '../../ui/Icon';
import { ToolButton } from '../../ui/ToolButton';

/** A parameter value as the table shows it: a length in mm, an angle in degrees, a plain number. */
export function formatParamValue(v: Value | undefined, kind: ParamKind): string {
  if (!v) return '–';
  if (v.kind === 'bool') return v.value ? 'true' : 'false';
  if (kind === 'angle') return `${formatMm((v.value * 180) / Math.PI)} deg`;
  if (kind === 'length') return `${formatMm(v.value)} mm`;
  return formatMm(v.value);
}

/** The names of the features, parameters and configurations that read a parameter. Empty when none does. */
export function usersOf(doc: ModelDocument, paramId: Id): string[] {
  const u = parameterUsage(doc, paramId);
  return [
    ...u.readBy.map((id) => nodeName(doc, `p:${id}`)),
    ...u.featuresUsing.map((id) => nodeName(doc, `f:${id}`)),
    ...u.configurationsOverriding.map((id) => `configuration ${id}`),
  ];
}

/** The default kind text for the add row, so that the expression matches the kind. */
function defaultExprFor(kind: ParamKind): string {
  return kind === 'angle' ? '45 deg' : kind === 'number' ? '1' : '10 mm';
}

export function ParameterTable() {
  const doc = useStore(modelling.store, (s) => s.document);
  const values = useStore(modelling.store, (s) => s.paramValues);
  const issues = useStore(modelling.store, (s) => s.paramIssues);
  const open = useWorkspace((s) => s.treeExpanded.parameters ?? true);
  const [addOpen, setAddOpen] = useState(false);
  const [adding, setAdding] = useState<{ name: string; expr: string; kind: ParamKind; error: string | null }>({ name: '', expr: '10 mm', kind: 'length', error: null });
  const env = envFromValues(doc, values);

  const add = async () => {
    const name = adding.name.trim();
    if (name === '') {
      setAdding({ ...adding, error: 'Give the parameter a name, such as wall.' });
      return;
    }
    const check = dimensionOfKind(adding.kind);
    let expr = adding.expr;
    if (check) {
      const c = checkScalar(adding.expr, check, env);
      if (!c.ok) {
        setAdding({ ...adding, error: c.message });
        return;
      }
      expr = c.expr;
    }
    const r = await modelling.addParameter(name, adding.kind, expr);
    if (r.ok) {
      setAdding({ name: '', expr: defaultExprFor(adding.kind), kind: adding.kind, error: null });
      setAddOpen(false);
    } else setAdding({ ...adding, error: r.message });
  };

  const onAddKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void add();
    }
    if (e.key === 'Escape') {
      e.stopPropagation();
      setAddOpen(false);
    }
  };

  return (
    <section className="parameters-section" aria-label="Parameters">
      <div className="section-title section-toggle">
        <button
          type="button"
          className="section-toggle-button"
          aria-expanded={open}
          aria-controls="parameter-table-body"
          onClick={() => workspaceStore.getState().setTreeExpanded('parameters', !open)}
        >
          <Icon name={open ? 'chevron-down' : 'chevron-right'} size={12} />
          Parameters
        </button>
        <span className="section-count">{doc.parameters.length}</span>
        <ToolButton
          label="Add a parameter"
          pressed={addOpen}
          onActivate={() => {
            setAddOpen((v) => !v);
            if (!open) workspaceStore.getState().setTreeExpanded('parameters', true);
          }}
          className="section-add"
          testId="param-add-toggle"
        >
          <Icon name="plus" size={12} />
        </ToolButton>
      </div>
      {open ? (
        <div id="parameter-table-body" className="parameter-body">
          {addOpen ? (
            <form
              className="param-add"
              aria-label="Add a parameter"
              onSubmit={(e) => {
                e.preventDefault();
                void add();
              }}
            >
              <label className="param-add-field">
                <span className="sr-only">New parameter name</span>
                <input
                  type="text"
                  placeholder="name"
                  value={adding.name}
                  data-testid="param-new-name"
                  autoFocus
                  aria-invalid={adding.error ? true : undefined}
                  onChange={(e) => setAdding({ ...adding, name: e.target.value, error: null })}
                  onKeyDown={onAddKey}
                />
              </label>
              <label className="param-add-field">
                <span className="sr-only">New parameter expression</span>
                <input
                  type="text"
                  placeholder="value"
                  value={adding.expr}
                  data-testid="param-new-expr"
                  aria-invalid={adding.error ? true : undefined}
                  onChange={(e) => setAdding({ ...adding, expr: e.target.value, error: null })}
                  onKeyDown={onAddKey}
                />
              </label>
              <label className="param-add-field param-kind">
                <span className="sr-only">Kind</span>
                <select
                  value={adding.kind}
                  data-testid="param-new-kind"
                  onChange={(e) => setAdding({ ...adding, kind: e.target.value as ParamKind, expr: defaultExprFor(e.target.value as ParamKind), error: null })}
                >
                  <option value="length">Length</option>
                  <option value="angle">Angle</option>
                  <option value="number">Number</option>
                </select>
              </label>
              <button type="submit" className="btn param-add-submit" data-testid="param-add">
                Add
              </button>
              {adding.error ? (
                <p className="field-error param-add-error" role="alert" data-testid="param-add-error">
                  {adding.error}
                </p>
              ) : null}
            </form>
          ) : null}
          {doc.parameters.length === 0 ? (
            <p className="muted tree-empty" data-testid="parameters-empty">
              No parameters yet. Use + to add one.
            </p>
          ) : (
            <ul className="param-list" aria-label="Parameters">
              {doc.parameters.map((p) => (
                <ParameterRow key={p.id} param={p} doc={doc} value={values.get(p.id)} issue={issues[p.id] ?? null} env={env} />
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}

function ParameterRow({
  param,
  doc,
  value,
  issue,
  env,
}: {
  param: Parameter;
  doc: ModelDocument;
  value: Value | undefined;
  issue: string | null;
  env: ReturnType<typeof envFromValues>;
}) {
  const [name, setName] = useState(param.name);
  const [expr, setExpr] = useState(param.expr);
  // A box the user has typed in is "dirty": its text is theirs until it is committed or dropped. An untouched box
  // follows the document, so an undo, a redo or a load shows the new value. Leaving an untouched box never edits.
  const nameDirty = useRef(false);
  const exprDirty = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!nameDirty.current) setName(param.name);
  }, [param.name]);
  useEffect(() => {
    if (!exprDirty.current) setExpr(param.expr);
  }, [param.expr]);
  const [error, setError] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const users = usersOf(doc, param.id);
  const usersText = users.length === 0 ? 'Not used' : `Used by ${users.join(', ')}`;
  const dim = dimensionOfKind(param.kind);
  const live = dim ? checkScalar(expr, dim, env) : null;
  const message = error ?? (live && !live.ok ? live.message : null) ?? issue;
  const valueText = formatParamValue(value, param.kind);
  // The value is shown only when it says something the expression does not: "wall * 2" shows "4 mm".
  const valueDiffers = valueText !== '–' && valueText !== param.expr.trim();

  const commitName = async () => {
    if (!nameDirty.current) return;
    const next = name.trim();
    nameDirty.current = false;
    if (next === param.name) return;
    const r = await modelling.renameParameter(param.id, next);
    if (!r.ok) {
      setError(r.message);
      setName(param.name);
    } else setError(null);
  };

  const commitExpr = async () => {
    if (!exprDirty.current) return;
    if (expr.trim() === param.expr) {
      exprDirty.current = false;
      return;
    }
    if (dim) {
      const c = checkScalar(expr, dim, env);
      // A refused text stays in the box, with its message, until the user changes or drops it.
      if (!c.ok) {
        setError(c.message);
        return;
      }
      exprDirty.current = false;
      const r = await modelling.setParameterExpression(param.id, c.expr);
      if (!r.ok) {
        setError(r.message);
        exprDirty.current = true;
      } else setError(null);
      return;
    }
    exprDirty.current = false;
    const r = await modelling.setParameterExpression(param.id, expr.trim());
    if (!r.ok) exprDirty.current = true;
    setError(r.ok ? null : r.message);
  };

  const remove = async () => {
    const r = await modelling.deleteParameter(param.id);
    setRefusal(r.ok ? null : r.message);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>, commit: () => void) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.currentTarget.blur();
      commit();
    }
    if (e.key === 'Escape') {
      e.stopPropagation();
      nameDirty.current = false;
      exprDirty.current = false;
      setName(param.name);
      setExpr(param.expr);
      setError(null);
    }
  };

  const errorId = `param-error-${param.id}`;
  return (
    <li
      className={`param-item ${message ? 'has-error' : ''}`}
      data-testid={`param-row-${param.name}`}
      title={usersText}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <div className="param-line">
        <input
          ref={nameInput}
          type="text"
          className="param-input param-name"
          aria-label={`Name of ${param.name}`}
          title={name}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          value={name}
          data-testid={`param-name-${param.name}`}
          onChange={(e) => {
            nameDirty.current = true;
            setName(e.target.value);
          }}
          onBlur={() => void commitName()}
          onKeyDown={(e) => onKey(e, () => void commitName())}
        />
        <input
          type="text"
          className="param-input param-expr"
          aria-label={`Expression for ${param.name}`}
          title={`${param.name} = ${expr}`}
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? errorId : undefined}
          value={expr}
          data-testid={`param-expr-${param.name}`}
          onChange={(e) => {
            exprDirty.current = true;
            setExpr(e.target.value);
            setError(null);
          }}
          onBlur={() => void commitExpr()}
          onKeyDown={(e) => onKey(e, () => void commitExpr())}
        />
        {/* The value is always in the document for tests and screen readers; it is drawn only when it differs. */}
        <span className={`param-value ${valueDiffers ? '' : 'is-same'}`} data-testid={`param-value-${param.name}`}>
          {valueDiffers ? `= ${valueText}` : valueText}
        </span>
        <ToolButton
          label={users.length > 0 ? `Delete ${param.name}. Used by ${users.join(', ')}.` : `Delete ${param.name}`}
          onActivate={() => void remove()}
          className="row-action param-delete"
          testId={`param-delete-${param.name}`}
        >
          <Icon name="trash" size={13} />
        </ToolButton>
      </div>
      {message ? (
        <p className="field-error param-error" id={errorId} role="alert" data-testid={`param-error-${param.name}`}>
          {message}
        </p>
      ) : null}
      <p className="sr-only" data-testid={`param-users-${param.name}`}>
        {usersText}
      </p>
      {refusal ? (
        <p className="field-error param-error" role="alert" data-testid={`param-refusal-${param.name}`}>
          {refusal}
        </p>
      ) : null}
      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label={`${param.name} actions`}
          onClose={() => setMenu(null)}
          items={[
            { label: 'Edit name', onSelect: () => nameInput.current?.focus(), testId: `menu-param-edit-${param.name}` },
            { label: 'Delete', onSelect: () => void remove(), testId: `menu-param-delete-${param.name}` },
          ]}
        />
      ) : null}
    </li>
  );
}
