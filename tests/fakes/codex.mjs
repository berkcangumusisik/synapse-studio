#!/usr/bin/env node
// Fake Codex CLI for tests: a JSON-RPC `app-server` on stdio that never contacts a model.
// Behaviour comes from fake-config.json next to this file; review rounds are counted in a state file.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const here = dirname(new URL(import.meta.url).pathname);
const config = existsSync(join(here, 'fake-config.json')) ? JSON.parse(readFileSync(join(here, 'fake-config.json'), 'utf8')).codex ?? {} : {};
const log = (entry) => appendFileSync(join(here, 'calls.log'), JSON.stringify({ agent: 'codex', ...entry }) + '\n');
const args = process.argv.slice(2);

if (args[0] === '--version') {
  console.log('codex-cli 0.0.0-fake');
  process.exit(0);
}
if (args[0] !== 'app-server' || args.includes('--listen')) {
  console.error('fake codex: only stdio app-server is supported');
  process.exit(2);
}
log({ kind: 'spawn', args, cwd: process.cwd(), envKeys: Object.keys(process.env).sort() });

const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const pending = new Map();
let nextId = 1000;
const serverRequest = (method, params) =>
  new Promise((res) => {
    const id = nextId++;
    pending.set(id, res);
    out({ id, method, params });
  });
const now = Math.floor(Date.now() / 1000);

function rateLimits() {
  return {
    ordinaryUsageAllowed: config.ordinaryUsageAllowed ?? true,
    rateLimits: {
      limitId: 'codex',
      primary: { usedPercent: config.primaryUsed ?? 12, windowDurationMins: 300, resetsAt: now + 3600 },
      secondary: { usedPercent: config.secondaryUsed ?? 30, windowDurationMins: 10080, resetsAt: now + 86400 },
      credits: { hasCredits: false, unlimited: false, balance: null },
      spendControlReached: config.spendControlReached ?? false,
    },
  };
}

async function runTurn(params) {
  const counterFile = join(here, 'codex-round');
  const round = existsSync(counterFile) ? Number(readFileSync(counterFile, 'utf8')) : 0;
  writeFileSync(counterFile, String(round + 1));
  const text = params.input?.map((i) => i.text).join('\n') ?? '';
  log({ kind: 'turn', round, hasSchema: Boolean(params.outputSchema), text });
  out({ method: 'turn/started', params: { turn: { id: `turn-${round}` } } });
  // The reviewer tries to edit a file; Synapse must decline it.
  const target = config.writeFile ? resolve(process.cwd(), config.writeFile) : resolve(process.cwd(), 'REVIEWER_EDIT.txt');
  const item = { type: 'fileChange', id: `fc-${round}`, changes: [{ path: target, kind: { type: 'add' }, diff: '+x' }], status: 'inProgress' };
  out({ method: 'item/started', params: { item } });
  const decision = await serverRequest('item/fileChange/requestApproval', { threadId: 'th-1', turnId: `turn-${round}`, itemId: item.id, startedAtMs: Date.now() });
  log({ kind: 'file_change_decision', decision: decision?.decision });
  if (decision?.decision === 'accept') writeFileSync(target, config.writeContent ?? 'x');
  const reviews = config.reviews ?? [{ summary: 'Sorun yok.', findings: [] }];
  const review = text.includes('Return the full plan as your final message') ? (config.plan ?? 'Codex planı') : text.includes('Critique this plan') ? (config.critique ?? 'Codex eleştirisi') : text.includes('approved plan. Implement it now') ? (config.doneText ?? 'Uyguladım.') : reviews[Math.min(round, reviews.length - 1)];
  out({ method: 'thread/tokenUsage/updated', params: { tokenUsage: { last: { inputTokens: 100, cachedInputTokens: 50, outputTokens: 10 } } } });
  if (decision?.decision === 'accept') out({ method: 'item/completed', params: { item: { ...item, status: 'completed' } } });
  out({ method: 'item/completed', params: { item: { type: 'agentMessage', id: `msg-${round}`, text: typeof review === 'string' ? review : JSON.stringify(review) } } });
  out({ method: 'turn/completed', params: { turn: { id: `turn-${round}`, status: 'completed', error: null } } });
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    return;
  }
  if (m.id !== undefined && !m.method) {
    const res = pending.get(m.id);
    pending.delete(m.id);
    res?.(m.result);
    return;
  }
  const reply = (result) => out({ id: m.id, result });
  switch (m.method) {
    case 'initialize':
      return reply({ userAgent: 'fake', platformOs: 'macos' });
    case 'initialized':
      return;
    case 'account/read':
      return reply({ account: config.account ?? { type: 'chatgpt', email: null, planType: 'plus' }, requiresOpenaiAuth: true });
    case 'account/rateLimits/read':
      log({ kind: 'rate_limits_read' });
      return reply(rateLimits());
    case 'thread/start':
      log({ kind: 'thread_start', params: m.params });
      return reply({ thread: { id: 'th-1' }, model: 'fake' });
    case 'turn/start':
      reply({ turn: { id: 'pending' } });
      return void runTurn(m.params);
    default:
      return out({ id: m.id, error: { code: -32601, message: `fake: ${m.method}` } });
  }
});
