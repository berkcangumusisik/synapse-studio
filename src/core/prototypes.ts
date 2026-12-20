// Three-variant prototypes generated with mock data into app-owned sandbox folders (never a repository).
// Each variant can use its own provider and model. Variants can be regenerated or combined into D.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Locale } from '@shared/types';
import type { PrototypeSet, PrototypeVariant, VariantKey } from '@shared/preview';
import { DEVICES } from '@shared/preview';
import type { Repository } from '@shared/tasks';
import type { AgentManager } from './agents/manager';
import { ClaudeSession } from './agents/claude';
import { CodexAppServer, codexLimitsFromResponse, withTimeout } from './agents/codex';
import { buildPolicy } from './agents/policy';

const LANGUAGE_NAMES: Record<string, string> = { tr: 'Turkish', en: 'English' };
type Emit = (topic: 'prototypes', payload: unknown) => void;

interface Row {
  id: string;
  brief: string;
  device: string;
  locale: string;
  repo_id: string | null;
  status: PrototypeSet['status'];
  variants: string;
  chosen: VariantKey | null;
  created_at: string;
  updated_at: string;
}

export interface NewPrototypeSet {
  brief: string;
  device: string;
  locale: string;
  repoId: string | null;
  variants: { key: VariantKey; provider: 'claude' | 'codex'; model: string; direction: string }[];
}

export class Prototypes {
  private running = new Map<string, { stop(): void }>();
  private root: string;

  constructor(
    private db: DatabaseSync,
    root: string,
    private agents: AgentManager,
    private repository: (id: string) => Repository | undefined,
    private emit: Emit,
    private interfaceLocale: () => Locale,
  ) {
    mkdirSync(root, { recursive: true });
    // Resolved once (e.g. /var → /private/var on macOS) so every scope check compares real paths.
    this.root = realpathSync(root);
  }

  private toSet(r: Row): PrototypeSet {
    return { id: r.id, brief: r.brief, device: r.device, locale: r.locale, repoId: r.repo_id, status: r.status, variants: JSON.parse(r.variants), chosen: r.chosen, createdAt: r.created_at, updatedAt: r.updated_at };
  }

  list(): PrototypeSet[] {
    return (this.db.prepare('SELECT * FROM prototypes ORDER BY created_at DESC').all() as unknown as Row[]).map((r) => this.toSet(r));
  }

  get(id: string): PrototypeSet | undefined {
    const row = this.db.prepare('SELECT * FROM prototypes WHERE id = ?').get(id) as unknown as Row | undefined;
    return row ? this.toSet(row) : undefined;
  }

  private save(set: PrototypeSet): PrototypeSet {
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE prototypes SET status = ?, variants = ?, chosen = ?, updated_at = ? WHERE id = ?')
      .run(set.status, JSON.stringify(set.variants), set.chosen, now, set.id);
    const saved = this.get(set.id)!;
    this.emit('prototypes', saved);
    return saved;
  }

  private patchVariant(id: string, key: VariantKey, patch: Partial<PrototypeVariant>): PrototypeSet {
    const set = this.get(id)!;
    const variants = set.variants.map((v) => (v.key === key ? { ...v, ...patch } : v));
    const busy = variants.some((v) => v.status === 'generating');
    return this.save({ ...set, variants, status: busy ? 'generating' : variants.some((v) => v.status === 'ready') ? 'ready' : set.status === 'draft' ? 'draft' : 'ready' });
  }

  /** Real path of the app-owned prototypes folder. */
  get rootPath(): string {
    return this.root;
  }

  dir(id: string, key?: VariantKey): string {
    const base = join(this.root, id);
    return key ? join(base, key) : base;
  }

  /** The entry file a preview opens, only if it exists inside the app's prototypes folder. */
  entry(id: string, key: VariantKey): string | null {
    const file = join(this.dir(id, key), 'index.html');
    return existsSync(file) && !relative(this.root, file).startsWith('..') ? file : null;
  }

  create(input: NewPrototypeSet): PrototypeSet {
    const brief = input.brief.trim();
    if (!brief) throw new Error('empty_brief');
    if (!DEVICES.some((d) => d.id === input.device)) throw new Error('unknown_device');
    if (input.variants.length !== 3) throw new Error('three_variants_required');
    const id = randomUUID();
    const now = new Date().toISOString();
    const variants: PrototypeVariant[] = input.variants.map((v) => ({
      key: v.key,
      provider: v.provider === 'codex' ? 'codex' : 'claude',
      model: v.model.trim(),
      direction: v.direction.trim(),
      status: 'pending',
      note: '',
    }));
    this.db
      .prepare('INSERT INTO prototypes (id, brief, device, locale, repo_id, status, variants, chosen, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)')
      .run(id, brief, input.device, input.locale, input.repoId, 'draft', JSON.stringify(variants), now, now);
    for (const v of variants) mkdirSync(this.dir(id, v.key), { recursive: true });
    const set = this.get(id)!;
    this.emit('prototypes', set);
    return set;
  }

  /** User confirmed the packet: generate every pending variant in parallel. */
  generate(id: string): void {
    const set = this.require(id);
    for (const v of set.variants) if (v.status === 'pending' || v.status === 'failed' || v.status === 'stopped') this.runVariant(set, v, this.variantPrompt(set, v));
  }

  regenerate(id: string, key: VariantKey, feedback: string): void {
    const set = this.require(id);
    const variant = set.variants.find((v) => v.key === key);
    if (!variant) throw new Error('unknown_variant');
    const text = [
      this.variantPrompt(set, variant),
      'A version of this prototype already exists in the current folder. Revise it according to this feedback, keeping what works:',
      feedback.trim() || variant.note || '(no extra feedback: make it clearly better while keeping the direction)',
    ].join('\n\n');
    this.runVariant(set, variant, text);
  }

  /** Builds variant D from selected parts of A–C, for the user to approve before any implementation. */
  combine(id: string, instructions: string): void {
    const set = this.require(id);
    if (!instructions.trim()) throw new Error('empty_instructions');
    const ready = set.variants.filter((v) => v.key !== 'D' && v.status === 'ready');
    if (ready.length < 2) throw new Error('need_two_ready_variants');
    const existing = set.variants.find((v) => v.key === 'D');
    const d: PrototypeVariant = existing ?? { key: 'D', provider: 'claude', model: ready[0]!.provider === 'claude' ? ready[0]!.model : '', direction: '', status: 'pending', note: '' };
    d.combinedFrom = instructions.trim();
    mkdirSync(this.dir(id, 'D'), { recursive: true });
    const saved = this.save({ ...set, variants: existing ? set.variants.map((v) => (v.key === 'D' ? d : v)) : [...set.variants, d] });
    const text = [
      this.basePrompt(saved),
      `Combine existing variants into a new prototype in the current folder. The variants are in: ${ready.map((v) => `${v.key} = ${this.dir(id, v.key)}`).join('; ')}.`,
      `What to take from each: ${instructions.trim()}`,
      ...ready.filter((v) => v.note).map((v) => `User note on ${v.key}: ${v.note}`),
      'Read the variants first. Produce one coherent design, not a patchwork.',
    ].join('\n\n');
    this.runVariant(saved, d, text, ready.map((v) => this.dir(id, v.key)));
  }

  note(id: string, key: VariantKey, text: string): PrototypeSet {
    this.require(id);
    return this.patchVariant(id, key, { note: text.slice(0, 2000) });
  }

  choose(id: string, key: VariantKey | null): PrototypeSet {
    const set = this.require(id);
    if (key && !set.variants.some((v) => v.key === key && v.status === 'ready')) throw new Error('variant_not_ready');
    return this.save({ ...set, chosen: key });
  }

  stop(id: string): void {
    for (const [runKey, run] of this.running) if (runKey.startsWith(`${id}:`)) run.stop();
  }

  /** Deletes the set and its app-owned sandbox folder (and nothing else). */
  delete(id: string): void {
    this.stop(id);
    const dir = this.dir(id);
    if (resolve(dir).startsWith(resolve(this.root) + '/')) rmSync(dir, { recursive: true, force: true });
    this.db.prepare('DELETE FROM prototypes WHERE id = ?').run(id);
    this.emit('prototypes', { deleted: id });
  }

  private require(id: string): PrototypeSet {
    const set = this.get(id);
    if (!set) throw new Error('prototype_not_found');
    return set;
  }

  private basePrompt(set: PrototypeSet): string {
    const device = DEVICES.find((d) => d.id === set.device)!;
    const repo = set.repoId ? this.repository(set.repoId) : undefined;
    const lang = LANGUAGE_NAMES[set.locale.split('-')[0]!] ?? set.locale;
    return [
      'You create a clickable UI prototype in the current folder for Synapse Studio.',
      'Rules: write a self-contained index.html (inline CSS and JavaScript are fine; extra local files are fine).',
      'No external URLs of any kind: no CDNs, web fonts, images, scripts, analytics or API calls. Use system fonts, inline SVG and mock data only.',
      `Target device: ${device.label}, ${device.width}×${device.height} CSS pixels. The interface language is ${lang} (locale ${set.locale}); all visible text must be in it.`,
      repo ? `You may read the repository at ${repo.path} for its design tokens and components, but never write there.` : '',
      `Brief: ${set.brief}`,
      `Reply briefly in ${LANGUAGE_NAMES[this.interfaceLocale()]}.`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  private variantPrompt(set: PrototypeSet, v: PrototypeVariant): string {
    const others = set.variants.filter((o) => o.key !== v.key && o.key !== 'D').map((o) => `${o.key}: ${o.direction || '(open)'}`);
    return [
      this.basePrompt(set),
      `Prototype variant ${v.key}. Design direction: ${v.direction || 'your own distinct direction'}.`,
      `The other variants follow these directions: ${others.join('; ')}. Yours must differ meaningfully in layout, navigation, information hierarchy and interaction, not just colours.`,
    ].join('\n\n');
  }

  private runVariant(set: PrototypeSet, v: PrototypeVariant, text: string, extraReadRoots: string[] = []): void {
    const runKey = `${set.id}:${v.key}`;
    if (this.running.has(runKey)) throw new Error('variant_busy');
    const check = this.agents.canRun(v.provider);
    if (!check.ok) {
      this.patchVariant(set.id, v.key, { status: 'stopped', error: check.reason });
      return;
    }
    const dir = this.dir(set.id, v.key);
    const repo = set.repoId ? this.repository(set.repoId) : undefined;
    this.patchVariant(set.id, v.key, { status: 'generating', error: undefined });
    const finish = (ok: boolean, error?: string) => {
      this.running.delete(runKey);
      this.patchVariant(set.id, v.key, ok && this.entry(set.id, v.key) ? { status: 'ready', error: undefined } : { status: 'failed', error: error ?? 'no_index_html' });
    };
    if (v.provider === 'claude') {
      const session = new ClaudeSession({
        executable: check.executable,
        cwd: dir,
        env: this.agents.env(),
        mode: 'implement',
        model: v.model || undefined,
        policy: buildPolicy({ readRoots: [dir, ...extraReadRoots, ...(repo ? [repo.path] : [])], writeRoots: [dir] }),
        addDirs: [...extraReadRoots, ...(repo ? [repo.path] : [])],
      });
      let done = false;
      session.on('rate_limit', (l) => this.agents.updateLimits(l));
      session.on('result', (r: { isError: boolean; text: string }) => {
        done = true;
        session.end();
        finish(!r.isError, r.isError ? r.text : undefined);
      });
      session.on('exit', (_c: number | null, reason: string | null) => {
        if (!done) {
          this.running.delete(runKey);
          this.patchVariant(set.id, v.key, { status: reason === 'cancelled' ? 'stopped' : 'failed', error: reason ?? 'exited' });
        }
      });
      this.running.set(runKey, { stop: () => session.stop('cancelled') });
      session.send(text);
      return;
    }
    // Codex: workspace-write inside the variant folder only; Synapse accepts a file change only when
    // every path is in that folder, and declines every command.
    const server = new CodexAppServer(check.executable, dir, this.agents.env(), {
      onFileChange: (changes) => changes.every((c) => resolve(dir, c.path).startsWith(resolve(dir) + '/')),
      onCommand: () => false,
    });
    let stopped = false;
    this.running.set(runKey, {
      stop: () => {
        stopped = true;
        server.stop();
      },
    });
    void (async () => {
      try {
        await withTimeout(server.initialize(), 20000);
        const limits = codexLimitsFromResponse(await withTimeout(server.request('account/rateLimits/read', {}), 20000));
        this.agents.updateLimits(limits);
        if (limits.blockedReason) throw new Error(limits.blockedReason);
        const completed = new Promise<void>((res, rej) => {
          server.on('notification', (method: string, params: Record<string, unknown>) => {
            if (method === 'account/rateLimits/updated') {
              const next = codexLimitsFromResponse({ rateLimits: params.rateLimits, ordinaryUsageAllowed: limits.includedUsageAllowed });
              this.agents.updateLimits(next);
              if (next.blockedReason) rej(new Error(next.blockedReason));
            }
            if (method === 'turn/completed') ((params.turn as { status?: string })?.status === 'completed' ? res() : rej(new Error('turn_failed')));
          });
          server.on('exit', () => rej(new Error(stopped ? 'cancelled' : 'codex_exited')));
        });
        const thread = await withTimeout(
          server.request<{ thread: { id: string } }>('thread/start', { cwd: dir, approvalPolicy: 'untrusted', sandbox: 'workspace-write', ephemeral: true, ...(v.model ? { model: v.model } : {}) }),
          30000,
        );
        await server.request('turn/start', { threadId: thread.thread.id, input: [{ type: 'text', text, text_elements: [] }] });
        await withTimeout(completed, 20 * 60 * 1000);
        server.stop();
        finish(true);
      } catch (err) {
        server.stop();
        const message = err instanceof Error ? err.message : String(err);
        this.running.delete(runKey);
        this.patchVariant(set.id, v.key, { status: message === 'cancelled' ? 'stopped' : 'failed', error: message });
      }
    })();
  }

  /** For tests and diagnostics: the generated entry file's text. */
  read(id: string, key: VariantKey): string | null {
    const file = this.entry(id, key);
    return file ? readFileSync(file, 'utf8') : null;
  }
}
