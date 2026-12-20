import { useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { Preferences } from '@shared/types';
import type { MessageKey } from '@shared/i18n';
import { useI18n } from '../i18n';
import { Composer } from './Composer';

const TABS = [
  { id: 'conversation', label: 'center.tab.conversation', empty: 'center.conversation.empty' },
  { id: 'diff', label: 'center.tab.diff', empty: 'center.diff.empty' },
  { id: 'preview', label: 'center.tab.preview', empty: 'center.preview.empty' },
] as const satisfies readonly { id: string; label: MessageKey; empty: MessageKey }[];

interface Props {
  draft: string;
  onDraftChange: (draft: string) => void;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  prefs: Preferences;
  onPrefsChange: (patch: Partial<Preferences>) => Promise<Preferences>;
}

export function CenterArea({ draft, onDraftChange, composerRef, prefs, onPrefsChange }: Props) {
  const { t } = useI18n();
  const [active, setActive] = useState<(typeof TABS)[number]['id']>('conversation');
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (event: KeyboardEvent) => {
    const index = TABS.findIndex((tab) => tab.id === active);
    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!delta) return;
    event.preventDefault();
    const next = (index + delta + TABS.length) % TABS.length;
    setActive(TABS[next]!.id);
    tabRefs.current[next]?.focus();
  };

  const current = TABS.find((tab) => tab.id === active)!;

  return (
    <section className="center">
      <div role="tablist" aria-label={t('center.tabs')} className="tabs" onKeyDown={onKeyDown}>
        {TABS.map((tab, index) => (
          <button
            key={tab.id}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            role="tab"
            type="button"
            id={`tab-${tab.id}`}
            aria-selected={tab.id === active}
            aria-controls={`tabpanel-${tab.id}`}
            tabIndex={tab.id === active ? 0 : -1}
            className="tabs__tab"
            onClick={() => setActive(tab.id)}
          >
            {t(tab.label)}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`tabpanel-${current.id}`} aria-labelledby={`tab-${current.id}`} className="center__content">
        <p className="empty empty--center">{t(current.empty)}</p>
      </div>
      {/* The composer stays mounted on every tab so its draft is never lost. */}
      <Composer ref={composerRef} draft={draft} onDraftChange={onDraftChange} prefs={prefs} onPrefsChange={onPrefsChange} />
    </section>
  );
}
