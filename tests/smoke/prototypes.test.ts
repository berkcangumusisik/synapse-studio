// Opt-in: three real prototype variants (Claude haiku ×2, Codex ×1) in a throwaway sandbox.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { Store } from '../../src/core/db';
import { AgentManager } from '../../src/core/agents/manager';
import { Prototypes } from '../../src/core/prototypes';
import type { ProviderLimits } from '@shared/agents';

it('generates three real variants without external URLs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'synapse-smoke-proto-'));
  const store = new Store(join(dir, 'db.sqlite'));
  const agents = new AgentManager(store, () => {});
  await agents.refresh();
  expect(agents.canRun('claude')).toMatchObject({ ok: true });
  expect(agents.canRun('codex')).toMatchObject({ ok: true });
  const protos = new Prototypes(store.db, join(dir, 'prototypes'), agents, () => undefined, () => {}, () => 'tr');
  const set = protos.create({
    brief: 'Tek ekran: yaklaşan 3 etkinliğin listesi (ad, tarih, yer). Küçük ve basit tut.',
    device: 'phone',
    locale: 'tr',
    repoId: null,
    variants: [
      { key: 'A', provider: 'claude', model: 'haiku', direction: 'Kart ızgarası' },
      { key: 'B', provider: 'claude', model: 'haiku', direction: 'Sade liste, alt sekmeler' },
      { key: 'C', provider: 'codex', model: '', direction: 'Zaman çizelgesi' },
    ],
  });
  protos.generate(set.id);
  const start = Date.now();
  while (protos.get(set.id)!.variants.some((v) => v.status === 'generating' || v.status === 'pending')) {
    if (Date.now() - start > 12 * 60 * 1000) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 1000));
  }
  const result = protos.get(set.id)!;
  const report = {
    variants: result.variants.map((v) => {
      const html = protos.read(set.id, v.key) ?? '';
      const folder = protos.dir(set.id, v.key);
      return { key: v.key, provider: v.provider, status: v.status, error: v.error, bytes: html.length, files: readdirSync(folder), externalUrls: html.match(/(?:src|href)\s*=\s*["']https?:\/\/[^"']+/gi) ?? [], lang: /<html[^>]*lang="([^"]+)"/i.exec(html)?.[1] ?? null };
    }),
    limits: agents.limits() as Partial<Record<string, ProviderLimits>>,
  };
  if (process.env.SMOKE_REPORT) writeFileSync(process.env.SMOKE_REPORT, JSON.stringify(report, null, 2));
  for (const v of report.variants) {
    expect(v.status, `${v.key}: ${v.error}`).toBe('ready');
    expect(v.externalUrls).toEqual([]);
  }
  store.close();
  rmSync(dir, { recursive: true, force: true });
});
