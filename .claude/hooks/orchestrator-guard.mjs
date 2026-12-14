// Keeps the main session (Opus) in the director role.
// Main session: may edit Markdown and .claude/, may not edit product code,
// and may only spawn Haiku agents. Subagents are never restricted here.
import { readFileSync } from 'node:fs';
import { relative, resolve, isAbsolute } from 'node:path';

function deny(reason) {
  console.log(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  }));
  process.exit(0);
}

let input;
try { input = JSON.parse(readFileSync(0, 'utf8')); } catch { process.exit(0); }
if (input.agent_id) process.exit(0);

const args = input.tool_input ?? {};

if (input.tool_name === 'Agent' || input.tool_name === 'Task') {
  if (args.subagent_type === 'fork') {
    deny('Forks run on Opus. Launch one of the Haiku agents in .claude/agents/ with a self-contained mission instead.');
  }
  if (args.model && !/haiku/i.test(args.model)) {
    deny('Subagents in this project run on Haiku. Omit the model argument.');
  }
  process.exit(0);
}

const root = process.env.CLAUDE_PROJECT_DIR ?? input.cwd ?? process.cwd();
const rel = relative(root, resolve(root, args.file_path ?? args.notebook_path ?? ''));
const outside = rel.startsWith('..') || isAbsolute(rel);
if (outside || rel.endsWith('.md') || rel.startsWith('.claude/')) process.exit(0);

deny(`The orchestrator does not edit product files (${rel}). Delegate this to a Haiku agent, and launch any other ready missions in the same message.`);
