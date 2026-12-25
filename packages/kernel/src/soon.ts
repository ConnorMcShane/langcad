/**
 * Runs something in the next macrotask, so that messages that wait, such as a cancel, are taken first. setTimeout(0) does that too, but it
 * waits one millisecond or more each time (four in a browser once they are nested), and a large model sends thousands of messages.
 */
const viaChannel = (): ((run: () => void) => void) => {
  const { port1, port2 } = new MessageChannel();
  const waiting: (() => void)[] = [];
  port1.onmessage = () => waiting.shift()?.();
  return (run) => {
    waiting.push(run);
    port2.postMessage(0);
  };
};

const immediate = (globalThis as { setImmediate?: (run: () => void) => unknown }).setImmediate;

/** In Node setImmediate: an open MessageChannel would keep a program from ending. */
export const soon: (run: () => void) => void = immediate ? (run) => void immediate(run) : viaChannel();
