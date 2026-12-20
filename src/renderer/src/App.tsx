import { useCallback, useEffect, useRef, useState } from 'react';
import type { Locale, MenuCommand, Preferences, TaskSummary } from '@shared/types';
import { LOCALE_NAMES, createTranslator } from '@shared/i18n';
import { I18nProvider } from './i18n';
import { FirstLaunch } from './components/FirstLaunch';
import { Workbench, type WorkbenchHandle } from './components/Workbench';
import { useAppearance } from './appearance';

export function App() {
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [tasks, setTasks] = useState<TaskSummary[]>([]);
  // Kept above the workbench so a language switch can never discard what the user has typed.
  const [draft, setDraft] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const workbench = useRef<WorkbenchHandle>(null);

  useEffect(() => {
    void window.synapse.request('prefs.get', undefined).then(setPrefs);
    void window.synapse.request('tasks.list', undefined).then(setTasks);
    return window.synapse.onPreferencesChanged(setPrefs);
  }, []);

  useEffect(() => window.synapse.onMenuCommand((command: MenuCommand) => workbench.current?.run(command)), []);

  useAppearance(prefs);

  const updatePrefs = useCallback(async (patch: Partial<Preferences>) => {
    const next = await window.synapse.request('prefs.set', patch);
    setPrefs(next);
    return next;
  }, []);

  const setLocale = useCallback(
    async (locale: Locale) => {
      await updatePrefs({ locale });
      setAnnouncement(createTranslator(locale)('language.changed', { name: LOCALE_NAMES[locale] }));
    },
    [updatePrefs],
  );

  if (!prefs) return null;
  if (!prefs.locale) return <FirstLaunch onChoose={(locale) => void updatePrefs({ locale })} />;

  return (
    <I18nProvider locale={prefs.locale}>
      <Workbench
        ref={workbench}
        prefs={prefs}
        tasks={tasks}
        draft={draft}
        onDraftChange={setDraft}
        onLocaleChange={setLocale}
        onPrefsChange={updatePrefs}
      />
      <div className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
    </I18nProvider>
  );
}
