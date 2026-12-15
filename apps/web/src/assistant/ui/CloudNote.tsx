// Shown for as long as a cloud provider is selected. Messages leave the Mac and may cost money, and the note says so
// without waiting for the first send.

import { isCloud } from '../domain/config';
import { useAssistant } from '../store';
import { CloudIcon } from './icons';
import type { ProviderChoice } from '../protocol/responses';

const NAME: Record<ProviderChoice, string> = { llamacpp: 'this Mac', anthropic: 'Anthropic', openai: 'OpenAI' };

export function CloudNote() {
  const provider = useAssistant((s) => s.provider);
  if (!isCloud(provider)) return null;
  return (
    <div className="assistant-note is-cloud" role="note" data-testid="cloud-note">
      <span className="assistant-note-icon">
        <CloudIcon />
      </span>
      <p>
        <strong>Messages leave this Mac.</strong> Your messages and attached images go to {NAME[provider]} over the internet, and each reply may be
        charged to your {NAME[provider]} account.
      </p>
    </div>
  );
}
