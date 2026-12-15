// Logging for the backend. It writes request metadata only: method, path, status and duration.
// Headers and bodies are never logged. Any text that might carry a secret goes through redact().

export type LogSink = (line: string) => void;

export function redact(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const s of secrets) {
    if (s.length >= 8) out = out.split(s).join('[redacted]');
  }
  return out;
}

export function createLogger(sink: LogSink = (l) => process.stderr.write(`${l}\n`), secrets: () => string[] = () => []) {
  return {
    info(msg: string): void {
      sink(`${new Date().toISOString()} INFO ${redact(msg, secrets())}`);
    },
    warn(msg: string): void {
      sink(`${new Date().toISOString()} WARN ${redact(msg, secrets())}`);
    },
    error(msg: string): void {
      sink(`${new Date().toISOString()} ERROR ${redact(msg, secrets())}`);
    },
  };
}

export type Logger = ReturnType<typeof createLogger>;
