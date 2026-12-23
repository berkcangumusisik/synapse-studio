import type { KeyboardEvent, ReactNode } from 'react';
import { useI18n } from '../i18n';
import type { EditorStore } from '../editor';
import { FileIcon } from './FileIcon';
import { Icon } from './Icon';

/** Open files as tabs. Preview tabs are italic; a dot marks unsaved text, as in VS Code. */
export function EditorTabs({ store, active, onSelect, children }: { store: EditorStore; active: boolean; onSelect: (key: string) => void; children?: ReactNode }) {
  const { t } = useI18n();
  const names = store.tabs.map((tab) => tab.path.split('/').pop()!);
  const onKeyDown = (event: KeyboardEvent) => {
    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const at = store.tabs.findIndex((tab) => tab.key === store.active);
    if (!delta || at < 0) return;
    event.preventDefault();
    onSelect(store.tabs[(at + delta + store.tabs.length) % store.tabs.length]!.key);
  };
  return (
    <div className="etabs">
      {children}
      {store.tabs.length > 0 && (
        <div className="etabs__list" role="tablist" aria-label={t('editor.tabs')} onKeyDown={onKeyDown}>
          {store.tabs.map((tab, i) => {
            const name = names[i]!;
            const selected = active && tab.key === store.active;
            // Two files with the same name show their folder too.
            const folder = names.filter((n) => n === name).length > 1 ? tab.path.split('/').slice(-2, -1)[0] : undefined;
            return (
              <div key={tab.key} className={`etab ${selected ? 'etab--active' : ''} ${tab.preview ? 'etab--preview' : ''} ${tab.dirty ? 'etab--dirty' : ''}`} title={tab.path}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  className="etab__open"
                  ref={(el) => {
                    if (selected) el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                  }}
                  onClick={() => onSelect(tab.key)}
                  onDoubleClick={() => store.pin(tab.key)}
                  onAuxClick={(e) => e.button === 1 && store.close(tab.key)}
                >
                  <FileIcon name={name} />
                  <span className="etab__name">{name}</span>
                  {folder && <span className="etab__folder">{folder}</span>}
                  {tab.dirty && <span className="sr-only">{t('editor.unsaved')}</span>}
                </button>
                <button type="button" className="etab__close" tabIndex={-1} onClick={() => store.close(tab.key)} aria-label={t('editor.close', { name })} title={`${t('editor.close', { name })} (⌘W)`}>
                  <span className="etab__dot" aria-hidden="true" />
                  <Icon name="close" size={14} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
