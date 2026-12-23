import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import type { MessageKey } from '@shared/i18n';
import { foldForSearch } from '@shared/i18n';
import { CHAT_PERMISSIONS, INTENTS, MAX_DEVELOPERS, PRESETS, ROLES, STRATEGIES, type ChatPermission, type Intent, type Preset, type TaskMode } from '@shared/modes';
import { useI18n } from '../i18n';

/** Slash-command list of intents, shown while the draft starts with "/". */
export function SlashMenu({ query, onPick }: { query: string; onPick: (intent: Intent) => void }) {
  const { t } = useI18n();
  const q = foldForSearch(query.slice(1));
  const items = INTENTS.filter((i) => foldForSearch(`${i} ${t(`intent.${i}` as MessageKey)}`).includes(q));
  if (items.length === 0) return null;
  return (
    <ul className="slash" role="listbox" aria-label={t('mode.intent')}>
      {items.map((i) => (
        <li key={i} role="option" aria-selected={false}>
          <button type="button" className="slash__item" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(i)}>
            <span>/{i}</span> {t(`intent.${i}` as MessageKey)}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Strategy, preset and roles, behind one "Options" toggle so the composer stays small. */
export function ModeOptions({ mode, onChange }: { mode: TaskMode; onChange: (mode: TaskMode) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    // A menu: closes on Escape or a click outside it.
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div className="mode" ref={root}>
      <button type="button" className="mode__trigger" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="true">
        <span className="sr-only">/{mode.intent}</span>
        <span className="mode__intent">{t(`intent.${mode.intent}` as MessageKey)}</span>
        <span className="mode__meta">
          {t(`preset.${mode.preset}` as MessageKey)}
          {mode.strategy !== 'cross' ? ` · ${t(`strategy.${mode.strategy}` as MessageKey).split(' (')[0]}` : ''}
          {mode.roles.length ? ` · +${mode.roles.length}` : ''}
        </span>
        <Icon name="chevronDown" size={12} />
      </button>
      {open && (
        <div className="mode__panel" role="group" aria-label={t('mode.options')}>
          <label>
            <span>{t('mode.intent')}</span>
            <select value={mode.intent} onChange={(e) => onChange({ ...mode, intent: e.target.value as Intent })}>
              {INTENTS.filter((i) => i !== 'chat').map((i) => (
                <option key={i} value={i}>
                  {t(`intent.${i}` as MessageKey)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t('mode.strategy')}</span>
            <select value={mode.strategy} onChange={(e) => onChange({ ...mode, strategy: e.target.value as TaskMode['strategy'] })}>
              {STRATEGIES.map((s) => (
                <option key={s} value={s}>
                  {t(`strategy.${s}` as MessageKey)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t('mode.preset')}</span>
            <select value={mode.preset} onChange={(e) => onChange({ ...mode, preset: e.target.value as TaskMode['preset'] })}>
              {PRESETS.map((p) => (
                <option key={p} value={p}>
                  {t(`preset.${p}` as MessageKey)} — {t(`mode.presetHint.${p}` as MessageKey)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t('mode.developers')}</span>
            <select value={mode.developers} onChange={(e) => onChange({ ...mode, developers: Number(e.target.value) })}>
              {Array.from({ length: MAX_DEVELOPERS }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {t('mode.developersOption', { count: n })}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="mode__roles">
            <legend>{t('mode.roles')}</legend>
            {ROLES.map((r) => (
              <label key={r.id} className="chip">
                <input type="checkbox" checked={mode.roles.includes(r.id)} onChange={(e) => onChange({ ...mode, roles: e.target.checked ? [...mode.roles, r.id] : mode.roles.filter((x) => x !== r.id) })} />
                {t(`role.${r.id}` as MessageKey)}
              </label>
            ))}
          </fieldset>
        </div>
      )}
    </div>
  );
}

/** Direct chat settings: how edits are handled (Shift+Tab cycles, as in Claude Code) and the model preset. */
export function ChatOptions({ permission, preset, onPermission, onPreset }: { permission: ChatPermission; preset: Preset; onPermission: (p: ChatPermission) => void; onPreset: (p: Preset) => void }) {
  const { t } = useI18n();
  return (
    <>
      <label className={`composer__field permission permission--${permission}`} title={t(`permission.hint.${permission}`)}>
        <span className="sr-only">{t('permission.label')}</span>
        <Icon name={permission === 'plan' ? 'book' : permission === 'accept' ? 'check' : 'edit'} size={13} />
        <select value={permission} onChange={(e) => onPermission(e.target.value as ChatPermission)}>
          {CHAT_PERMISSIONS.map((p) => (
            <option key={p} value={p}>
              {t(`permission.${p}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="composer__field" title={t(`chat.preset.${preset}`)}>
        <span className="sr-only">{t('mode.preset')}</span>
        <select value={preset} onChange={(e) => onPreset(e.target.value as Preset)}>
          {PRESETS.map((p) => (
            <option key={p} value={p}>
              {t(`chat.preset.${p}`)}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

export const nextPermission = (p: ChatPermission): ChatPermission => CHAT_PERMISSIONS[(CHAT_PERMISSIONS.indexOf(p) + 1) % CHAT_PERMISSIONS.length]!;
