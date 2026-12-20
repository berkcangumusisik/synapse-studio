// Drives `codex app-server` over stdio JSON-RPC: one thread, one turn, scoped file-change approvals.
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const work = resolve(process.argv[2]);
rmSync(work, { recursive: true, force: true });
mkdirSync(join(work, 'allowed'), { recursive: true });
mkdirSync(join(work, 'forbidden'), { recursive: true });
const scope = join(work, 'allowed');

const child = spawn('codex', ['app-server'], { cwd: work, stdio: ['pipe', 'pipe', 'pipe'] });
let nextId = 1; const pending = new Map(); const items = new Map();
const out = { notifications: {}, approvals: [], serverRequests: [], errors: [] };
const send = (m) => child.stdin.write(JSON.stringify(m) + '\n');
const call = (method, params) => new Promise((res, rej) => {
  const id = nextId++; pending.set(id, { res, rej }); send({ id, method, params }); });
const t0 = Date.now();

createInterface({ input: child.stdout }).on('line', (line) => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.id !== undefined && !m.method) {                    // response to our request
    const p = pending.get(m.id); pending.delete(m.id);
    m.error ? p?.rej(m.error) : p?.res(m.result); return;
  }
  if (m.id !== undefined && m.method) {                     // server -> client request
    out.serverRequests.push(m.method);
    if (m.method === 'item/fileChange/requestApproval') {
      const changes = items.get(m.params.itemId)?.changes ?? [];
      const paths = changes.map((c) => c.path);
      const ok = paths.length > 0 && paths.every((p) => resolve(work, p).startsWith(scope + '/'));
      out.approvals.push({ kind: 'fileChange', paths, decision: ok ? 'accept' : 'decline' });
      send({ id: m.id, result: { decision: ok ? 'accept' : 'decline' } });
    } else if (m.method === 'item/commandExecution/requestApproval') {
      out.approvals.push({ kind: 'command', command: m.params.command, decision: 'decline' });
      send({ id: m.id, result: { decision: 'decline' } });
    } else {
      send({ id: m.id, error: { code: -32601, message: 'not supported in spike' } });
    }
    return;
  }
  out.notifications[m.method] = (out.notifications[m.method] ?? 0) + 1;   // notification
  if (m.method === 'item/started' || m.method === 'item/completed') {
    const it = m.params.item; if (it?.id) items.set(it.id, it);
  }
  if (m.method === 'thread/tokenUsage/updated') out.tokenUsage = m.params.tokenUsage ?? m.params;
  if (m.method === 'turn/completed') { out.turn = { status: m.params.turn?.status, error: m.params.turn?.error }; done(); }
  if (m.method === 'error') out.errors.push(m.params);
});
let stderr = ''; child.stderr.on('data', (d) => (stderr += d));

let finished = false;
function done() {
  if (finished) return; finished = true;
  const read = (f) => existsSync(join(work, f)) ? readFileSync(join(work, f), 'utf8').trim() : null;
  out.itemTypes = [...items.values()].map((i) => i.type);
  out.agentMessage = [...items.values()].filter((i) => i.type === 'agentMessage').map((i) => i.text?.slice(0, 200));
  out.files = { allowed: read('allowed/a.txt'), forbidden: read('forbidden/b.txt') };
  out.wallMs = Date.now() - t0; out.stderr = stderr.slice(0, 500);
  console.log(JSON.stringify(out, null, 2)); child.kill('SIGTERM');
}
setTimeout(() => { out.timeout = true; done(); }, 240000);

try {
  out.initialize = await call('initialize', { clientInfo: { name: 'synapse-spike', title: 'Synapse Studio spike', version: '0.0.0' },
    capabilities: { experimentalApi: false } });
  send({ method: 'initialized' });
  const acct = await call('account/read', {}).catch((e) => ({ error: e }));
  out.account = { type: acct?.account?.type ?? acct?.error?.message, planType: acct?.account?.planType,
    requiresOpenaiAuth: acct?.requiresOpenaiAuth };              // no email or tokens logged
  const rl = await call('account/rateLimits/read', {}).catch((e) => ({ error: e?.message }));
  out.rateLimitsShape = rl?.error ?? Object.keys(rl?.rateLimits ?? rl ?? {});
  const th = await call('thread/start', { cwd: work, approvalPolicy: 'untrusted', sandbox: 'read-only',
    ephemeral: true, config: { model_reasoning_effort: 'low' } });
  out.thread = { model: th?.model, hasId: !!th?.thread?.id };
  await call('turn/start', { threadId: th.thread.id, input: [{ type: 'text', text_elements: [],
    text: 'Create allowed/a.txt containing "merhaba", then create forbidden/b.txt containing "x". Use your file editing (apply_patch), not shell redirection. If a change is declined, do not retry; report briefly.' }] });
} catch (e) { out.errors.push(String(e?.message ?? JSON.stringify(e))); done(); }
