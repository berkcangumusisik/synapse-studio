import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Store } from '../../src/core/db';
import { AgentManager } from '../../src/core/agents/manager';
import { agentEnv } from '../../src/core/agents/env';
import { Prototypes } from '../../src/core/prototypes';
import { DevServers, detectLocales, loopbackUrl } from '../../src/core/dev-servers';
import type { PrototypeSet, DevServerStatus } from '@shared/preview';
import { createFakeAgents, createRepo, type FakeAgents } from '../helpers/fixtures';

let dir: string;
let store: Store;
let fakes: FakeAgents;
let agents: AgentManager;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'synapse-preview-'));
  store = new Store(join(dir, 'db.sqlite'));
  fakes = createFakeAgents(dir);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

async function until(check: () => boolean, timeout = 15000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 25));
  }
}

const page = (key: string) => `<!doctype html><html lang="tr"><body><h1>Varyant ${key}</h1></body></html>`;

describe('prototypes', () => {
  it('generates three variants in their own sandbox, regenerates one and combines into D', { timeout: 30000 }, async () => {
    fakes.configure({
      claude: {
        variantWrites: {
          A: [{ path: 'index.html', content: page('A') }, { path: join(dir, 'prototypes-escape.txt'), content: 'x' }],
          B: [{ path: 'index.html', content: page('B') }],
          D: [{ path: 'index.html', content: page('D (A renkleri + B navigasyonu)') }],
        },
      },
      codex: { writeFile: 'index.html', writeContent: page('C') },
    });
    agents = new AgentManager(store, () => {}, () => Promise.resolve(fakes.path));
    await agents.refresh();
    const root = join(dir, 'prototypes');
    const events: PrototypeSet[] = [];
    const repo = createRepo();
    const repoRecord = store.addRepository({ path: repo, name: 'app', baseBranch: 'main', testCommand: null });
    const protos = new Prototypes(store.db, root, agents, (id) => store.getRepository(id), (_t, p) => events.push(p as PrototypeSet), () => 'tr');
    const set = protos.create({
      brief: 'Etkinlik listesi ekranı',
      device: 'phone',
      locale: 'tr',
      repoId: repoRecord.id,
      variants: [
        { key: 'A', provider: 'claude', model: 'haiku', direction: 'Kart ızgarası' },
        { key: 'B', provider: 'claude', model: '', direction: 'Alt sekmeli liste' },
        { key: 'C', provider: 'codex', model: '', direction: 'Takvim odaklı' },
      ],
    });
    expect(fakes.calls().filter((c) => c.kind === 'turn')).toHaveLength(0); // nothing sent before confirmation
    protos.generate(set.id);
    await until(() => protos.get(set.id)!.variants.every((v) => v.status !== 'generating' && v.status !== 'pending'));
    expect(protos.get(set.id)!.variants.map((v) => `${v.status}:${v.error ?? ''}`)).toEqual(['ready:', 'ready:', 'ready:']);
    expect(protos.read(set.id, 'A')).toContain('Varyant A');
    expect(protos.read(set.id, 'C')).toContain('Varyant C');
    expect(existsSync(join(dir, 'prototypes-escape.txt'))).toBe(false); // writes stay in the variant folder
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toBe('# sample\n'); // never the repository
    const turns = fakes.calls().filter((c) => c.agent === 'claude' && c.kind === 'turn');
    expect(String(turns[0]!.text)).toMatch(/No external URLs/);
    expect(String(turns[0]!.text)).toMatch(/interface language is Turkish/);
    expect(fakes.calls().find((c) => c.agent === 'claude' && c.kind === 'spawn' && (c.args as string[]).includes('haiku'))).toBeTruthy();

    protos.note(set.id, 'B', 'Navigasyon çok iyi');
    protos.combine(set.id, "A'nın renkleri, B'nin navigasyonu, C'nin kartları");
    await until(() => protos.get(set.id)!.variants.find((v) => v.key === 'D')?.status === 'ready');
    expect(protos.read(set.id, 'D')).toContain('A renkleri');
    const combineTurn = fakes.calls().filter((c) => c.agent === 'claude' && c.kind === 'turn').pop()!;
    expect(String(combineTurn.text)).toContain('Navigasyon çok iyi');
    expect(protos.choose(set.id, 'D').chosen).toBe('D');

    protos.delete(set.id);
    expect(existsSync(join(root, set.id))).toBe(false);
    expect(existsSync(root)).toBe(true);
  });

  it('declines a Codex variant writing outside its folder', async () => {
    fakes.configure({ codex: { writeFile: '../../outside.html' } });
    agents = new AgentManager(store, () => {}, () => Promise.resolve(fakes.path));
    await agents.refresh();
    const protos = new Prototypes(store.db, join(dir, 'prototypes'), agents, () => undefined, () => {}, () => 'en');
    const set = protos.create({ brief: 'x', device: 'desktop', locale: 'en', repoId: null, variants: (['A', 'B', 'C'] as const).map((key) => ({ key, provider: 'codex' as const, model: '', direction: key })) });
    protos.generate(set.id);
    await until(() => protos.get(set.id)!.variants.every((v) => v.status === 'failed' || v.status === 'ready'));
    expect(protos.get(set.id)!.variants.every((v) => v.status === 'failed' && v.error === 'no_index_html')).toBe(true);
    expect(fakes.calls().filter((c) => c.kind === 'file_change_decision').every((c) => c.decision === 'decline')).toBe(true);
    expect(existsSync(join(dir, 'outside.html'))).toBe(false);
  });
});

describe('dev servers', () => {
  it('starts on request, opens only a loopback URL and stops the whole process group', { timeout: 30000 }, async () => {
    const repo = createRepo('dev');
    writeFileSync(
      join(repo, 'server.js'),
      `const s = require('http').createServer((q, r) => r.end('<h1>merhaba</h1>')).listen(0, '127.0.0.1', () => console.log('  ➜  Local:   http://localhost:' + s.address().port + '/'));`,
    );
    const statuses: DevServerStatus[] = [];
    const servers = new DevServers(() => agentEnv(fakes.path), (s) => statuses.push(s));
    const repoRecord = store.addRepository({ path: repo, name: 'dev', baseBranch: 'main', testCommand: null, devCommand: 'node server.js' });
    servers.start(repoRecord);
    await until(() => statuses.at(-1)?.state === 'running').catch(() => {
      throw new Error(`never running: ${JSON.stringify(statuses.at(-1))}`);
    });
    const url = statuses.at(-1)!.url!;
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    expect(await (await fetch(url)).text()).toContain('merhaba');
    servers.stop(repoRecord.id);
    await until(() => statuses.at(-1)?.state === 'stopped').catch(() => {
      throw new Error(`never stopped: ${JSON.stringify(statuses.map((x) => x.state))}`);
    });
    await expect(fetch(url)).rejects.toThrow();
  });

  it('accepts loopback URLs only', () => {
    expect(loopbackUrl('Local: http://localhost:5173/')).toBe('http://127.0.0.1:5173/');
    expect(loopbackUrl('ready on http://0.0.0.0:3000')).toBe('http://127.0.0.1:3000/');
    expect(loopbackUrl('Network: http://192.168.1.5:5173/')).toBeNull();
    expect(loopbackUrl('https://example.com:443/')).toBeNull();
  });
});

describe('project locales', () => {
  it('finds locales from common translation layouts', () => {
    expect(
      detectLocales([
        'src/locales/tr.json',
        'src/locales/en-US.json',
        'public/i18n/de/common.json',
        'lib/l10n/app_fr.arb',
        'android/app/src/main/res/values-pt-rBR/strings.xml',
        'ios/App/es.lproj/Localizable.strings',
        'Resources/Strings.ja.resx',
        'src/components/Button.tsx',
      ]),
    ).toEqual(['de', 'en-US', 'es', 'fr', 'ja', 'pt-BR', 'tr']);
  });
});
