import { ToolButton } from '../../ui/ToolButton';
import { TOOL_CATALOG, type ToolInfo } from '../tools/catalog';
import type { SketchMode } from '../interaction/session';
import { SketchToolIcon } from './SketchIcons';

export interface SketchToolbarProps {
  readonly mode: SketchMode;
  readonly onPick: (info: ToolInfo) => void;
  readonly disabled?: boolean;
}

const GROUP_ORDER: ToolInfo['group'][] = ['points', 'curves', 'shapes', 'arcs', 'modify'];

/** Tool strip for the sketcher. Every tool has an icon, a tooltip with its shortcut, and a keyboard path. */
export function SketchToolbar({ mode, onPick, disabled = false }: SketchToolbarProps) {
  return (
    <div className="sk-toolbar" role="toolbar" aria-label="Sketch tools" data-testid="sketch-toolbar">
      {GROUP_ORDER.map((group, gi) => (
        <span key={group} className="sk-group" style={{ display: 'contents' }}>
          {gi > 0 ? <span className="sk-sep" aria-hidden="true" /> : null}
          {TOOL_CATALOG.filter((t) => t.group === group).map((t) => (
            <ToolButton
              key={t.kind}
              label={t.label}
              shortcut={t.shortcut}
              pressed={mode === t.kind}
              disabled={disabled}
              onActivate={() => onPick(t)}
              tipSide="below"
              testId={`sketch-tool-${t.kind}`}
            >
              <SketchToolIcon kind={t.kind} />
            </ToolButton>
          ))}
        </span>
      ))}
    </div>
  );
}
