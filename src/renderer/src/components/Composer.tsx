import { useEffect, useState, type Ref } from 'react';
import type { Preferences, ResponseLanguage } from '@shared/types';
import { LOCALE_NAMES } from '@shared/i18n';
import { ACTIVE_STATES } from '@shared/tasks';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { DEFAULT_MODE, type TaskMode } from '@shared/modes';
import { ModeOptions, SlashMenu } from './ModePicker';
import { Icon } from './Icon';

interface Props {
  ref?: Ref<HTMLTextAreaElement>;
  draft: string;
  onDraftChange: (draft: string) => void;
  prefs: Preferences;
  onPrefsChange: (patch: Partial<Preferences>) => Promise<Preferences>;
  studio: Studio;
}

export function Composer({ ref, draft, onDraftChange, prefs, onPrefsChange, studio }: Props) {
  const { t } = useI18n();
  const task = studio.selectedTask;
  const kind: 'create' | 'revise' | 'busy' =
    !task || ['planned', 'ready', 'failed', 'cancelled'].includes(task.state) ? 'create' : task.state === 'awaiting_approval' ? 'revise' : 'busy';
  const [repoIds, setRepoIds] = useState<string[]>([]);
  const [mode, setMode] = useState<TaskMode>(DEFAULT_MODE);
  const slash = mode && /^\/\S*$/.test(draft) ? draft : null;
  useEffect(() => {
    // Default to the first repository; drop repositories that were disconnected.
    setRepoIds((prev) => {
      const kept = prev.filter((id) => studio.repos.some((r) => r.id === id));
      return kept.length || !studio.repos[0] ? kept : [studio.repos[0].id];
    });
  }, [studio.repos]);

  useEffect(() => {
    // Grow with the text up to about ten lines; shrink back when the draft is sent.
    const el = document.getElementById('composer-input') as HTMLTextAreaElement | null;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [draft]);

  const canSubmit = draft.trim().length > 0 && !slash && (kind === 'revise' || (kind === 'create' && repoIds.length > 0));

  const submit = async () => {
    if (!canSubmit) return;
    const ok = kind === 'create' ? await studio.createTask(draft, repoIds, prefs.responseLanguage, mode) : await studio.revise(task!.id, draft);
    if (ok) onDraftChange('');
  };

  return (
    <form
      className="composer"
      aria-label={t('composer.label')}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {kind === 'create' && slash !== null && (
        <SlashMenu
          query={slash}
          onPick={(intent) => {
            setMode((m) => ({ ...m, intent }));
            onDraftChange('');
          }}
        />
      )}
      {kind === 'create' && studio.repos.length > 1 && (
        <fieldset className="composer__repos">
          <legend className="sr-only">{t('composer.repos')}</legend>
          {studio.repos.map((repo) => (
            <label key={repo.id} className="chip">
              <input
                type="checkbox"
                checked={repoIds.includes(repo.id)}
                onChange={(e) => setRepoIds((prev) => (e.target.checked ? [...prev, repo.id] : prev.filter((id) => id !== repo.id)))}
              />
              {repo.name}
            </label>
          ))}
        </fieldset>
      )}
      <label htmlFor="composer-input" className="sr-only">
        {t('composer.label')}
      </label>
      <textarea
        id="composer-input"
        ref={ref}
        className="composer__input"
        rows={2}
        value={draft}
        placeholder={kind === 'revise' ? t('composer.revisePlaceholder') : t('composer.placeholder')}
        onChange={(event) => onDraftChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void submit();
          }
        }}
      />
      <div className="composer__bar">
        {kind === 'create' && <ModeOptions mode={mode} onChange={setMode} />}
        <label className="composer__field" title={t('response.label')}>
          <span className="sr-only">{t('response.label')}</span>
          <Icon name="globe" size={13} />
          <select
            value={prefs.responseLanguage}
            aria-describedby="response-hint"
            onChange={(event) => void onPrefsChange({ responseLanguage: event.target.value as ResponseLanguage })}
          >
            <option value="follow">{t('response.follow')}</option>
            <option value="tr" lang="tr">
              {LOCALE_NAMES.tr}
            </option>
            <option value="en" lang="en">
              {LOCALE_NAMES.en}
            </option>
          </select>
        </label>
        <span id="response-hint" className="hint composer__hint" title={t('response.hint')}>
          {kind === 'busy' && task && ACTIVE_STATES.includes(task.state) ? t('composer.busy') : ''}
        </span>
        <button
          type="submit"
          className="send"
          disabled={!canSubmit}
          aria-describedby={canSubmit ? undefined : 'send-disabled'}
          aria-label={kind === 'revise' ? t('composer.revise') : t('composer.create')}
          title={`${kind === 'revise' ? t('composer.revise') : t('composer.create')} (⌘↩)`}
        >
          <Icon name="arrowUp" size={16} />
        </button>
        <span id="send-disabled" className="sr-only">
          {t('composer.sendDisabled')}
        </span>
      </div>
    </form>
  );
}
