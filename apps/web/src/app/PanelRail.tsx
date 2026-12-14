import { appCommands } from '../commands/app-commands';
import { commandById, type CommandId } from '../commands/commands';
import type { PanelSide } from '../state/workspace-store';
import { Icon } from '../ui/Icon';
import { ToolButton } from '../ui/ToolButton';

const COMMAND: Record<PanelSide, CommandId> = { left: 'panel.left', right: 'panel.right' };

/** Thin strip shown in place of a collapsed panel, with the button that restores it. */
export function PanelRail({ side, label }: { side: PanelSide; label: string }) {
  const command = commandById(appCommands, COMMAND[side]);
  return (
    <div className="panel-rail">
      <ToolButton
        label={label}
        shortcut={command.shortcut}
        onActivate={() => command.run()}
        tipSide={side === 'left' ? 'right' : 'left'}
        testId={`expand-${side}`}
      >
        <Icon name={side === 'left' ? 'panel-right' : 'panel-left'} />
      </ToolButton>
    </div>
  );
}
