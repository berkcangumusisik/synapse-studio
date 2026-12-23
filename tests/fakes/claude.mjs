#!/usr/bin/env node
// Fake Claude Code CLI for tests. Speaks the same stream-json + stdio control protocol as the real CLI
// (see spikes S1/S7), never contacts a model. Behaviour comes from fake-config.json next to this file.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const here = dirname(new URL(import.meta.url).pathname);
const config = existsSync(join(here, 'fake-config.json')) ? JSON.parse(readFileSync(join(here, 'fake-config.json'), 'utf8')).claude ?? {} : {};
const log = (entry) => appendFileSync(join(here, 'calls.log'), JSON.stringify({ agent: 'claude', ...entry }) + '\n');
const args = process.argv.slice(2);

if (args[0] === '--version') {
  console.log('9.9.9 (Fake Claude Code)');
  process.exit(0);
}
if (args[0] === 'auth' && args[1] === 'status') {
  console.log(JSON.stringify(config.authStatus ?? { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max' }));
  process.exit(0);
}

const mode = args[args.indexOf('--permission-mode') + 1];
const resume = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : null;
const fork = args.includes('--fork-session');
const settingSources = args.includes('--setting-sources') ? args[args.indexOf('--setting-sources') + 1] : null;
log({ kind: 'spawn', mode, resume, fork, settingSources, args, cwd: process.cwd(), envKeys: Object.keys(process.env).sort() });

const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const pending = new Map();
let nextId = 1;
const control = (request) =>
  new Promise((res) => {
    const id = `fake-${nextId++}`;
    pending.set(id, res);
    out({ type: 'control_request', request_id: id, request });
  });
if (resume && config.lostSession === resume) {
  console.error(`No conversation found with session ID: ${resume}`);
  process.exit(1);
}
const sessionId = resume && !fork ? resume : `fake-session-${process.pid}`;
let turn = 0;

async function handleTurn(text) {
  turn++;
  log({ kind: 'turn', mode, turn, text });
  out({ type: 'system', subtype: 'init', session_id: sessionId, model: 'fake-model', permissionMode: mode, apiKeySource: config.apiKeySource ?? 'none' });
  if (config.rateLimit) out({ type: 'rate_limit_event', rate_limit_info: config.rateLimit, session_id: sessionId });
  if (config.hangAfterInit) return; // lets tests stop the session from the outside
  if (config.hangInImplement && mode !== 'plan') return;
  const denials = [];
  if (mode === 'plan') {
    out({ type: 'assistant', message: { content: [{ type: 'text', text: config.planIntro ?? 'Planı hazırlıyorum.' }] } });
    // A write attempt during planning must be refused by Synapse.
    const hook = await control({ subtype: 'hook_callback', callback_id: 'synapse-scope', input: { hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: resolve(process.cwd(), 'PLAN_WRITE.txt'), content: 'x' } } });
    const decision = hook?.hookSpecificOutput?.permissionDecision;
    log({ kind: 'hook', tool: 'Write', phase: 'plan', decision });
    if (decision === 'allow') writeFileSync(resolve(process.cwd(), 'PLAN_WRITE.txt'), 'x');
    else denials.push({ tool_name: 'Write' });
    const planText = text.includes('Return only JSON') ? (config.reviewJson ?? '{"summary":"ok","findings":[]}') : text.includes('Critique this plan') ? (config.critique ?? 'Eleştiri: test eksik.') : text.includes('Merge these two plans') ? (config.merged ?? 'Birleşik plan') : (config.plan ?? '1. Değişiklik yap\n2. Test et');
    const exit = await control({ subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: { plan: planText } });
    log({ kind: 'exit_plan', behavior: exit?.behavior });
  } else {
    const isFix = text.includes('reviewer found');
    const stream = /Your workstream: "([^"]+)"/.exec(text)?.[1];
    const variant = /Prototype variant ([A-D])\./.exec(text)?.[1] ?? (text.includes('Combine existing variants') ? 'D' : undefined);
    const writes = (isFix ? config.fixWrites : stream ? (config.streamWrites?.[stream] ?? []) : variant ? (config.variantWrites?.[variant] ?? []) : config.writes) ?? [];
    if (config.delayMs) await new Promise((r) => setTimeout(r, config.delayMs));
    for (const w of [...writes, ...(isFix ? [] : config.forbiddenWrites ?? [])]) {
      const path = w.path.startsWith('/') ? w.path : resolve(process.cwd(), w.path);
      const hook = await control({ subtype: 'hook_callback', callback_id: 'synapse-scope', input: { hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: path, content: w.content } } });
      let decision = hook?.hookSpecificOutput?.permissionDecision;
      log({ kind: 'hook', tool: 'Write', path, decision, stream, at: Date.now() });
      if (decision === 'ask') {
        // Like the real CLI: "ask" from a hook leads to the host's permission request, which waits for a person.
        const answer = await control({ subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: path, content: w.content } });
        decision = answer?.behavior;
        log({ kind: 'permission', path, decision, message: answer?.message });
      }
      if (decision === 'allow') {
        if (w.pauseBeforeWriteMs) await new Promise((r) => setTimeout(r, w.pauseBeforeWriteMs));
        mkdirSync(dirname(path), { recursive: true });
        if (config.atomicWrites) {
          // Like the real CLI: write a temporary sibling, then rename it into place.
          const tmp = `${path}.tmp.${process.pid}.${Math.random().toString(16).slice(2, 14)}`;
          writeFileSync(tmp, w.content);
          await new Promise((r) => setTimeout(r, 60));
          renameSync(tmp, path);
        } else writeFileSync(path, w.content);
        await control({ subtype: 'hook_callback', callback_id: 'synapse-written', input: { hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: path, content: w.content } } });
        if (w.thenWaitMs) await new Promise((r) => setTimeout(r, w.thenWaitMs));
      } else denials.push({ tool_name: 'Write', tool_input: { file_path: path } });
    }
    const bash = await control({ subtype: 'hook_callback', callback_id: 'synapse-scope', input: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf /' } } });
    log({ kind: 'hook', tool: 'Bash', decision: bash?.hookSpecificOutput?.permissionDecision });
    const done = config.doneText ?? 'Değişiklikleri yaptım.';
    if (args.includes('--include-partial-messages')) out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: done } } });
    out({ type: 'assistant', message: { content: [{ type: 'text', text: done }] } });
  }
  out({ type: 'result', subtype: 'success', is_error: false, result: config.resultText ?? 'ok', session_id: sessionId, usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 0 }, permission_denials: denials });
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    return;
  }
  if (m.type === 'control_request' && m.request?.subtype === 'initialize') {
    log({ kind: 'initialize', hooks: m.request.hooks });
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
  } else if (m.type === 'control_response') {
    const res = pending.get(m.response?.request_id);
    pending.delete(m.response?.request_id);
    res?.(m.response?.response);
  } else if (m.type === 'user') {
    const text = m.message?.content?.filter((c) => c.type === 'text').map((c) => c.text).join('\n') ?? '';
    for (const c of m.message?.content ?? []) if (c.type === 'image') log({ kind: 'image', mediaType: c.source?.media_type, bytes: Buffer.from(c.source?.data ?? '', 'base64').length });
    void handleTurn(text);
  }
});
process.stdin.on('end', () => setTimeout(() => process.exit(0), 20));
