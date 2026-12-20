// PreToolUse hook: deny file writes outside SPIKE_SCOPE before any permission prompt happens.
import { readFileSync, appendFileSync } from 'node:fs';
const ev = JSON.parse(readFileSync(0, 'utf8'));
const scope = process.env.SPIKE_SCOPE;
const p = ev.tool_input?.file_path ?? ev.tool_input?.notebook_path;
const out = { hookSpecificOutput: { hookEventName: 'PreToolUse' } };
if (p && scope && !p.startsWith(scope + '/')) {
  out.hookSpecificOutput.permissionDecision = 'deny';
  out.hookSpecificOutput.permissionDecisionReason = `File ${p} is owned by another task or outside scope.`;
}
if (process.env.SPIKE_HOOK_LOG) appendFileSync(process.env.SPIKE_HOOK_LOG,
  JSON.stringify({ tool: ev.tool_name, path: p, decision: out.hookSpecificOutput.permissionDecision ?? 'pass' }) + '\n');
process.stdout.write(JSON.stringify(out));
