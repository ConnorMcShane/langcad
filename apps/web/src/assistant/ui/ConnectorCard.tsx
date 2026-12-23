// The way in for Claude Code: a folded line in the assistant panel. Open, it has the switch, the one command to run, and what the
// connection is doing. It explains itself, because the chat happens in another program.

import { useState } from 'react';
import { backendBaseUrl } from '../domain/config';
import { useConnector } from '../connector/connector-store';

export const CONNECT_COMMAND = `claude mcp add -s user --transport http cad ${backendBaseUrl()}/mcp`;

export function ConnectorCard() {
  const s = useConnector();
  const [copied, setCopied] = useState(false);
  const status = !s.on
    ? s.replaced ? 'Off here: another window of the app took over' : 'Off'
    : s.link !== 'listening' ? 'Waiting for the assistant backend'
      : s.client === '' ? 'On. Waiting for Claude Code'
        : s.last === '' ? `Connected to ${s.client}` : `${s.client}: ${s.working ? 'working' : s.last}`;
  return (
    <details className="connector" data-testid="connector" open={s.on && s.client === '' ? true : undefined}>
      <summary>
        <span className={`connector-dot ${s.on ? (s.link === 'listening' ? 'is-on' : 'is-waiting') : ''}`} aria-hidden="true" />
        <span className="connector-title">Use Claude Code</span>
        <span className="connector-status" role="status" data-testid="connector-status">{status}</span>
      </summary>
      <div className="connector-body">
        <label className="check-row">
          <input type="checkbox" checked={s.on} data-testid="connector-toggle" onChange={(e) => s.setOn(e.target.checked)} />
          Let Claude Code work on the open part
        </label>
        <p>Uses your own Claude plan. You chat in Claude Code, and the parts appear here. Run this once in a terminal:</p>
        <div className="connector-command">
          <code data-testid="connector-command">{CONNECT_COMMAND}</code>
          <button
            type="button"
            className="btn"
            onClick={() => void navigator.clipboard.writeText(CONNECT_COMMAND).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <p>Then start Claude Code and ask for a part. While this is on, the text and pictures of the open part go to Anthropic when Claude reads it.</p>
      </div>
    </details>
  );
}
