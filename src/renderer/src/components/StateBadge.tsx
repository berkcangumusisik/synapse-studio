import type { TaskState } from '@shared/tasks';
import type { MessageKey } from '@shared/i18n';
import { useI18n } from '../i18n';

const TONE: Partial<Record<TaskState, string>> = {
  awaiting_approval: 'warn',
  needs_decision: 'warn',
  blocked: 'warn',
  planning: 'info',
  preflight: 'info',
  implementing: 'info',
  reviewing: 'info',
  fixing: 'info',
  testing: 'info',
  chatting: 'info',
  chat_waiting: 'warn',
  ready: 'ok',
  planned: 'ok',
  failed: 'error',
};

export function StateBadge({ state }: { state: TaskState }) {
  const { t } = useI18n();
  return (
    <span className={`badge badge--${TONE[state] ?? 'neutral'}`} data-state={state}>
      {t(`state.${state}` as MessageKey)}
    </span>
  );
}
