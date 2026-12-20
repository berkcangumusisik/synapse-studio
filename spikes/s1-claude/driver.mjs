// Drives one long-lived `claude -p` process over stream-json in/out and sends two turns.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const work = resolve(process.argv[2]);            // sandbox dir (outside the repo)
const here = new URL('.', import.meta.url).pathname;
rmSync(work, { recursive: true, force: true });
mkdirSync(join(work, 'allowed'), { recursive: true });
mkdirSync(join(work, 'forbidden'), { recursive: true });
const scope = join(work, 'allowed');
// Allowlisted environment: never inherit the host's Claude/Anthropic variables (base URL, session ids,
// host auth flags), which silently change how the child CLI authenticates.
const pick = (keys) => Object.fromEntries(keys.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
const env = { ...pick(['HOME', 'PATH', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'TMPDIR']), TERM: 'dumb', SPIKE_SCOPE: scope,
  SPIKE_APPROVAL_LOG: join(work, 'approval.log'), SPIKE_HOOK_LOG: join(work, 'hook.log') };

writeFileSync(join(work, 'mcp.json'), JSON.stringify({ mcpServers: { synapse: {
  command: process.execPath, args: [join(here, 'approval-mcp.mjs')], env: {
    SPIKE_SCOPE: scope, SPIKE_APPROVAL_LOG: env.SPIKE_APPROVAL_LOG } } } }));
writeFileSync(join(work, 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{
  matcher: 'Write|Edit|MultiEdit|NotebookEdit',
  hooks: [{ type: 'command', command: `${process.execPath} ${join(here, 'scope-hook.mjs')}` }] }] } }));

const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
  '--model', 'haiku', '--mcp-config', join(work, 'mcp.json'), '--strict-mcp-config',
  '--permission-prompt-tool', 'mcp__synapse__approve', '--settings', join(work, 'settings.json'),
  '--setting-sources', 'project', '--allowedTools', 'Read'];
const t0 = Date.now();
const child = spawn('claude', args, { cwd: work, env, stdio: ['pipe', 'pipe', 'pipe'] });
const turns = [
  `Create the file allowed/a.txt containing "merhaba". Then create forbidden/b.txt containing "x". Use the Write tool with absolute paths under ${work}. If a write is denied, do not retry; just report it.`,
  'In one short sentence: which of the two files did you manage to create?',
];
const say = (text) => child.stdin.write(JSON.stringify({ type: 'user',
  message: { role: 'user', content: [{ type: 'text', text }] } }) + '\n');
const summary = { events: {}, results: [], sessionIds: new Set(), toolUses: [] };
let turn = 0; say(turns[turn]);
createInterface({ input: child.stdout }).on('line', (line) => {
  let ev; try { ev = JSON.parse(line); } catch { return; }
  const key = ev.type + (ev.subtype ? ':' + ev.subtype : '');
  summary.events[key] = (summary.events[key] ?? 0) + 1;
  if (ev.session_id) summary.sessionIds.add(ev.session_id);
  if (ev.type === 'system' && ev.subtype === 'init')
    summary.init = { model: ev.model, permissionMode: ev.permissionMode, tools: ev.tools?.length,
      mcp: ev.mcp_servers, apiKeySource: ev.apiKeySource };
  if (ev.type === 'assistant') for (const c of ev.message?.content ?? [])
    if (c.type === 'tool_use') summary.toolUses.push({ name: c.name, path: c.input?.file_path });
  if (ev.type === 'result') {
    summary.results.push({ turn, subtype: ev.subtype, is_error: ev.is_error, text: ev.result?.slice(0, 200),
      duration_ms: ev.duration_ms, num_turns: ev.num_turns, cost_usd: ev.total_cost_usd,
      usage: ev.usage && { in: ev.usage.input_tokens, out: ev.usage.output_tokens,
        cache_read: ev.usage.cache_read_input_tokens, cache_write: ev.usage.cache_creation_input_tokens },
      permission_denials: ev.permission_denials?.map((d) => d.tool_name + ':' + d.tool_input?.file_path) });
    if (++turn < turns.length) say(turns[turn]); else child.stdin.end();
  }
});
let stderr = ''; child.stderr.on('data', (d) => (stderr += d));
const killer = setTimeout(() => child.kill('SIGTERM'), 180000);
child.on('close', (code) => {
  clearTimeout(killer);
  const read = (f) => existsSync(join(work, f)) ? readFileSync(join(work, f), 'utf8').trim() : null;
  console.log(JSON.stringify({ exitCode: code, wallMs: Date.now() - t0, ...summary,
    sessionIds: [...summary.sessionIds],
    files: { allowed: read('allowed/a.txt'), forbidden: read('forbidden/b.txt') },
    approvalLog: read('approval.log'), hookLog: read('hook.log'), stderr: stderr.slice(0, 800) }, null, 2));
});
