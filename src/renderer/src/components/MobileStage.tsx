import type { MobileApp } from '@shared/mobile';
import type { DeviceInfo } from '@shared/recording';
import type { Repository } from '@shared/tasks';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { Icon } from './Icon';

export interface BuildPrompt {
  device: DeviceInfo;
  command: string;
}

/** The command that builds and installs the app on this device. */
export function buildCommand(app: MobileApp, device: DeviceInfo): string | null {
  const template = device.kind === 'ios' ? app.build.ios : app.build.android;
  // Expo knows emulators by their name, the other tools by their serial number.
  const target = device.kind === 'android' && app.framework === 'expo' ? (device.avd ?? device.id) : device.id;
  return template?.replace('{device}', /^[\w.:-]+$/.test(target) ? target : `"${target.replace(/["\\$`]/g, '')}"`) ?? null;
}

const NAMES = { expo: 'Expo', 'react-native': 'React Native', flutter: 'Flutter' };

/** A mobile project: its bundler, and the devices its real app can be opened on. */
export function MobileStage({
  app,
  repo,
  studio,
  devices,
  total,
  busy,
  prompt,
  onShowAll,
  onRun,
  onBuild,
  onDismiss,
}: {
  app: MobileApp;
  repo: Repository;
  studio: Studio;
  devices: DeviceInfo[];
  total: number;
  busy: boolean;
  prompt: BuildPrompt | null;
  onShowAll: () => void;
  onRun: (id: string) => void;
  onBuild: (command: string) => void;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  const status = studio.servers[repo.id];
  const starting = status?.state === 'starting' && !app.metro;
  return (
    <div className="mobile">
      <header className="mobile__head">
        <span className="blank__icon" aria-hidden="true">
          <Icon name="deviceMobile" size={22} />
        </span>
        <div>
          <h2 className="page__title">{repo.name}</h2>
          <p className="page__body">{t('mobile.body', { framework: NAMES[app.framework] })}</p>
        </div>
      </header>

      {app.framework !== 'flutter' && (
        <div className="mobile__metro">
          <span className={`status-dot status-dot--${app.metro ? 'ok' : 'off'}`} aria-hidden="true" />
          <span data-testid="metro">{app.metro ? t('mobile.metroOn', { url: app.metro.replace('http://', '') }) : starting ? t('mobile.metroStarting') : t('mobile.metroOff')}</span>
          {!app.metro && !starting && repo.devCommand && (
            <button type="button" className="button button--small" onClick={() => void studio.call('servers.start', { repoId: repo.id })}>
              {t('mobile.metroStart')}
            </button>
          )}
          {status?.state === 'error' && <code className="mobile__error">{status.output.trim().split('\n').slice(-2).join(' ')}</code>}
        </div>
      )}

      {prompt && (
        <section className="mobile__build" aria-label={t('mobile.buildTitle', { device: prompt.device.name })}>
          <h3>{t('mobile.buildTitle', { device: prompt.device.name })}</h3>
          <p className="hint">{t('mobile.buildBody')}</p>
          <code>{prompt.command}</code>
          <div className="mobile__buttons">
            <button type="button" className="button button--primary" onClick={() => onBuild(prompt.command)}>
              <Icon name="terminal" size={14} />
              {t('mobile.build')}
            </button>
            <button type="button" className="button" onClick={onDismiss}>
              {t('editor.cancel')}
            </button>
          </div>
        </section>
      )}

      <h3 className="page__section">{t('mobile.devices')}</h3>
      <ul className="mobile__devices">
        {devices.map((d) => (
          <li key={d.id} data-testid={`run-${d.avd ?? d.id}`}>
            <Icon name="deviceMobile" size={18} />
            <span className="mobile__name">
              {d.name}
              <small>
                {d.os} · {(d.running ? t('dev.running') : t('dev.off')).toLocaleLowerCase()}
              </small>
            </span>
            <button type="button" className={`button ${d.running ? 'button--primary' : ''}`} disabled={busy} onClick={() => onRun(d.id)}>
              {d.running ? t('mobile.run') : t('mobile.bootAndRun')}
            </button>
          </li>
        ))}
      </ul>
      {devices.length === 0 && <p className="hint">{t('rec.noDevices')}</p>}
      {total > devices.length && (
        <button type="button" className="dp__more" onClick={onShowAll}>
          {t('dev.showAll', { count: total })}
        </button>
      )}
    </div>
  );
}
