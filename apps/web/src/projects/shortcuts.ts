// Save and Open from the keyboard. Cmd+S and Ctrl+S save the project and never reach the browser's own dialog. They
// also work while a field has the focus, because saving is wanted from the project name too.
import type { ProjectController } from './project-controller';

export function installProjectShortcuts(target: Window, controller: ProjectController): () => void {
  const onKeyDown = (event: KeyboardEvent): void => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 's' && !event.shiftKey) {
      event.preventDefault();
      void controller.save();
    } else if (key === 'o' && !event.shiftKey) {
      event.preventDefault();
      controller.openDialog();
    }
  };
  target.addEventListener('keydown', onKeyDown, { capture: true });
  return () => target.removeEventListener('keydown', onKeyDown, { capture: true });
}
