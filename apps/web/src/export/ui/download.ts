// Starts the browser's download of an export file. Only the main thread's Blob and link are used; the bytes were made in the worker.
import type { ExportFile } from '../export-part';

export function downloadFile(file: ExportFile): void {
  const url = URL.createObjectURL(new Blob([file.bytes], { type: file.type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
