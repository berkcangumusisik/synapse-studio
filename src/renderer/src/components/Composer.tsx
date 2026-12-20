import { useEffect, useState, type Ref } from 'react';
import type { Preferences, ResponseLanguage } from '@shared/types';
import { LOCALE_NAMES } from '@shared/i18n';
import { ACTIVE_STATES } from '@shared/tasks';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';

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
  const mode: 'create' | 'revise' | 'busy' =
    !task || ['planned', 'ready', 'failed', 'cancelled'].includes(task.state) ? 'create' : task.state === 'awaiting_approval' ? 'revise' : 'busy';
  const [repoIds, setRepoIds] = useState<string[]>([]);
  useEffect(() => {
    // Default to the first repository; drop repositories that were disconnected.
    setRepoIds((prev) => {
      const kept = prev.filter((id) => studio.repos.some((r) => r.id === id));
      return kept.length || !studio.repos[0] ? kept : [studio.repos[0].id];
    });
  }, [studio.repos]);

  const canSubmit = draft.trim().length > 0 && (mode === 'revise' || (mode === 'create' && repoIds.length > 0));

  const submit = async () => {
    if (!canSubmit) return;
    const ok = mode === 'create' ? await studio.createTask(draft, repoIds, prefs.responseLanguage) : await studio.revise(task!.id, draft);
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
      {mode === 'create' && studio.repos.length > 0 && (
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
        rows={3}
        value={draft}
        placeholder={mode === 'revise' ? t('composer.revisePlaceholder') : t('composer.placeholder')}
        onChange={(event) => onDraftChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void submit();
          }
        }}
      />
      <div className="composer__bar">
        <label className="composer__field">
          <span>{t('response.label')}</span>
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
        <span id="response-hint" className="hint composer__hint">
          {mode === 'busy' && task && ACTIVE_STATES.includes(task.state) ? t('composer.busy') : t('response.hint')}
        </span>
        <button type="submit" className="button button--primary" disabled={!canSubmit} aria-describedby={canSubmit ? undefined : 'send-disabled'}>
          {mode === 'revise' ? t('composer.revise') : t('composer.create')}
        </button>
        <span id="send-disabled" className="sr-only">
          {t('composer.sendDisabled')}
        </span>
      </div>
    </form>
  );
}
