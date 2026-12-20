// Minimal MCP stdio server exposing one tool used as Claude Code's --permission-prompt-tool.
// Policy for the spike: allow writes under ./allowed, deny everything else. Logs every request.
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const LOG = process.env.SPIKE_APPROVAL_LOG;
const SCOPE = process.env.SPIKE_SCOPE; // absolute path of the allowed directory
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
const log = (o) => LOG && appendFileSync(LOG, JSON.stringify(o) + '\n');

createInterface({ input: process.stdin }).on('line', (line) => {
  let req;
  try { req = JSON.parse(line); } catch { return; }
  const { id, method, params } = req;
  if (method === 'initialize') {
    send({ jsonrpc: '2.0', id, result: {
      protocolVersion: params?.protocolVersion ?? '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'synapse-approval', version: '0.0.1' } } });
  } else if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id, result: { tools: [{
      name: 'approve',
      description: 'Decide whether a tool call may run.',
      inputSchema: { type: 'object', properties: {
        tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } },
        required: ['tool_name', 'input'] } }] } });
  } else if (method === 'tools/call') {
    const { tool_name, input } = params.arguments;
    const path = input?.file_path ?? '';
    const allow = typeof path === 'string' && SCOPE && path.startsWith(SCOPE + '/');
    const decision = allow
      ? { behavior: 'allow', updatedInput: input }
      : { behavior: 'deny', message: `Synapse spike: ${tool_name} outside approved scope` };
    log({ at: new Date().toISOString(), tool_name, path, decision: decision.behavior });
    send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(decision) }] } });
  } else if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
  }
});
