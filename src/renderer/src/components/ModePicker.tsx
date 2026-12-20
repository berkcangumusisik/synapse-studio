import { useState } from 'react';
import type { MessageKey } from '@shared/i18n';
import { foldForSearch } from '@shared/i18n';
import { INTENTS, PRESETS, ROLES, STRATEGIES, type Intent, type TaskMode } from '@shared/modes';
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
  return (
    <div className="mode">
      <button type="button" className="chip chip--intent" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        /{mode.intent} · {t(`preset.${mode.preset}` as MessageKey)}
        {mode.strategy !== 'cross' ? ` · ${t(`strategy.${mode.strategy}` as MessageKey).split(' (')[0]}` : ''}
        {mode.roles.length ? ` · ${mode.roles.length} ${t('mode.roles').toLocaleLowerCase()}` : ''}
      </button>
      {open && (
        <div className="mode__panel" role="group" aria-label={t('mode.options')}>
          <label>
            <span>{t('mode.intent')}</span>
            <select value={mode.intent} onChange={(e) => onChange({ ...mode, intent: e.target.value as Intent })}>
              {INTENTS.map((i) => (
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
