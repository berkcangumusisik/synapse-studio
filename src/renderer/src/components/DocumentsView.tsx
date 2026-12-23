import { useEffect, useState } from 'react';
import type { DocumentEntry } from '@shared/preview';
import { DEVICES } from '@shared/preview';
import { useI18n } from '../i18n';
import { Icon } from './Icon';
import { EmptyState } from './Page';
import { PreviewPane } from './PreviewPane';
import { RecorderPanel } from './RecorderPanel';

/** Plans, reports, guides, PDFs and Markdown at phone, tablet and desktop widths, with a presentation mode. */
export function DocumentsView() {
  const { t, locale } = useI18n();
  const [docs, setDocs] = useState<DocumentEntry[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [device, setDevice] = useState('phone');
  const [landscape, setLandscape] = useState(false);
  const [presenting, setPresenting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    void window.synapse.documents.list().then((list) => {
      setDocs(list);
      setSelected((s) => s ?? list[0]?.id ?? null);
    });
  }, []);

  useEffect(() => {
    document.body.classList.toggle('presenting', presenting);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPresenting(false);
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.classList.remove('presenting');
      window.removeEventListener('keydown', onKey);
    };
  }, [presenting]);

  const doc = docs.find((d) => d.id === selected) ?? null;
  const open = async () => {
    setError(null);
    try {
      const added = await window.synapse.documents.open();
      if (added) {
        setDocs((prev) => [added, ...prev]);
        setSelected(added.id);
      }
    } catch (err) {
      setError(String(err));
    }
  };
  if (docs.length === 0)
    return (
      <EmptyState icon="book" title={t('doc.emptyTitle')} body={t('doc.intro')}>
        <button type="button" className="button button--primary" onClick={() => void open()}>
          <Icon name="folderOpened" size={14} />
          {t('doc.open')}
        </button>
        {error && <p className="callout callout--error">{error}</p>}
      </EmptyState>
    );
  return (
    <div className={`preview-view ${presenting ? 'preview-view--presenting' : ''}`}>
      <aside className="preview-view__sources" aria-label={t('doc.title')}>
        <button type="button" className="button button--block" onClick={() => void open()}>
          <Icon name="plus" size={14} />
          {t('doc.open')}
        </button>
        {error && <p className="problem">{error}</p>}
        <ul className="list">
          {docs.map((d) => (
            <li key={d.id}>
              <button type="button" className="list__item list__button" aria-current={d.id === selected ? 'true' : undefined} onClick={() => setSelected(d.id)}>
                <span className="list__title">{d.name}</span>
                <span className="badge badge--neutral">{d.kind.toLocaleUpperCase(locale)}</span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section className="preview-view__main">
        {doc ? (
          <>
            <div className="toolbar" role="toolbar" aria-label={t('preview.toolbar')}>
              <label>
                <span>{t('preview.device')}</span>
                <select value={device} onChange={(e) => setDevice(e.target.value)}>
                  {DEVICES.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label} ({d.width}×{d.height})
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className="button button--small" aria-pressed={landscape} onClick={() => setLandscape((l) => !l)}>
                {landscape ? t('preview.landscape') : t('preview.portrait')}
              </button>
              <button type="button" className="button button--small" aria-pressed={presenting} onClick={() => setPresenting((p) => !p)}>
                {presenting ? t('doc.exitFullscreen') : t('doc.fullscreen')}
              </button>
              <button
                type="button"
                className="button button--ghost button--small"
                onClick={async () => {
                  await window.synapse.documents.remove(doc.id);
                  setDocs((prev) => prev.filter((d) => d.id !== doc.id));
                  setSelected(null);
                }}
              >
                {t('doc.remove')}
              </button>
              <RecorderPanel paneIds={[`doc-${doc.id}`]} name={doc.name} onArmedChange={setArmed} />
            </div>
            <div className={`preview-grid ${armed ? 'preview-grid--armed' : ''}`}>
              <PreviewPane key={doc.id} id={`doc-${doc.id}`} spec={{ url: encodeURI(`file://${doc.path}`), device, landscape, locale, colorScheme: 'light' }} reloadToken={0} label={doc.name} />
            </div>
          </>
        ) : (
          <p className="empty empty--center">{t('doc.empty')}</p>
        )}
      </section>
    </div>
  );
}
