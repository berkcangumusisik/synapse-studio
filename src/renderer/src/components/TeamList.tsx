import type { MessageKey } from '@shared/i18n';
import type { DeveloperRole } from '@shared/modes';
import { useI18n } from '../i18n';
import { deriveScene, isDeveloper, type Person } from '../office';
import type { Studio } from '../studio';
import { Icon, Logo, type IconName } from './Icon';

const ICONS: Record<DeveloperRole | 'codex', IconName> = { frontend: 'preview', backend: 'server', mobile: 'deviceMobile', tests: 'pass', codex: 'eye' };

export function personName(t: ReturnType<typeof useI18n>['t'], id: Person['id']): string {
  return id === 'synapse' ? 'Synapse' : t(id === 'codex' ? 'team.reviewer' : `team.${id}`);
}

/** A coloured tile per role; the same colours are worn in the office. */
export function RoleMark({ id, size = 20 }: { id: Person['id']; size?: number }) {
  return (
    <span className={`role-mark role-mark--${id}`} style={{ width: size, height: size }} aria-hidden="true">
      {id === 'synapse' ? <Logo size={size * 0.62} /> : <Icon name={ICONS[id]} size={size * 0.64} />}
    </span>
  );
}

/** The team as it is right now: four Claude specialists, the Codex reviewer and Synapse. */
export function TeamList({ studio }: { studio: Studio }) {
  const { t } = useI18n();
  return (
    <ul className="team">
      {deriveScene(studio.tasks, studio.latestEvents).map((p) => {
        const about = p.stream ?? p.task?.title;
        const runs = isDeveloper(p.id) ? 'Claude' : p.id === 'codex' ? 'Codex' : null;
        return (
          <li key={p.id} className={`team__row ${p.activity === 'idle' ? 'team__row--idle' : ''}`}>
            <button type="button" className="team__button" disabled={!p.task} onClick={() => p.task && studio.selectTask(p.task.id)} title={p.detail ?? p.task?.title}>
              <RoleMark id={p.id} />
              <span className="team__name">{personName(t, p.id)}</span>
              <span className="team__about">{about ?? runs}</span>
              <span className={`team__state team__state--${p.activity}`}>{t(`office.${p.activity}` as MessageKey)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
