import { useEffect, useMemo, useState, type Ref } from 'react';
import type { Preferences, ResponseLanguage } from '@shared/types';
import { LOCALE_NAMES } from '@shared/i18n';
import { ACTIVE_STATES, CHAT_STATES } from '@shared/tasks';
import { useI18n } from '../i18n';
import type { Studio } from '../studio';
import { DEFAULT_MODE, DEVELOPER_ROLES, isDeveloperRole, type ChatPermission, type DeveloperRole, type TaskMode } from '@shared/modes';
import { ChatOptions, ModeOptions, nextPermission, SlashMenu } from './ModePicker';
import { Icon } from './Icon';
import { RoleMark } from './TeamList';
import { FileIcon } from './FileIcon';
import { fuzzyFind } from '../fuzzy';

interface Props {
  ref?: Ref<HTMLTextAreaElement>;
  draft: string;
  onDraftChange: (draft: string) => void;
  prefs: Preferences;
  onPrefsChange: (patch: Partial<Preferences>) => Promise<Preferences>;
  studio: Studio;
}

type Kind = 'chat' | 'task';
const KIND_KEY = 'synapse.composer';
const ROLE_KEY = 'synapse.chatRole';

/** The developer picked last; a new chat starts with them. */
export const savedRole = (): DeveloperRole => {
  const saved = localStorage.getItem(ROLE_KEY);
  return isDeveloperRole(saved) ? saved : 'frontend';
};

export function Composer({ ref, draft, onDraftChange, prefs, onPrefsChange, studio }: Props) {
  const { t } = useI18n();
  const task = studio.selectedTask;
  const chat = task?.mode.intent === 'chat' ? task : null;
  const [kind, setKind] = useState<Kind>(() => (localStorage.getItem(KIND_KEY) === 'task' ? 'task' : 'chat'));
  const [repoIds, setRepoIds] = useState<string[]>([]);
  const [mode, setMode] = useState<TaskMode>(DEFAULT_MODE);
  const [role, setRole] = useState<DeveloperRole>(savedRole);
  const pickKind = (next: Kind) => {
    setKind(next);
    localStorage.setItem(KIND_KEY, next);
  };

  const step: 'chat' | 'reply' | 'answering' | 'create' | 'revise' | 'busy' = chat
    ? chat.state === 'chat'
      ? 'reply'
      : 'answering'
    : !task || ['planned', 'ready', 'failed', 'cancelled'].includes(task.state)
      ? kind === 'chat'
        ? 'chat'
        : 'create'
      : task.state === 'awaiting_approval'
        ? 'revise'
        : 'busy';
  const starting = step === 'chat' || step === 'create';
  const chatting = step === 'chat' || step === 'reply' || step === 'answering';
  const permission = chat?.mode.permission ?? mode.permission;
  const setPermission = (next: ChatPermission) => (chat ? void studio.chatOptions(chat.id, { permission: next }) : setMode((m) => ({ ...m, permission: next })));
  const slash = starting && /^\/\S*$/.test(draft) ? draft : null;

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

  const running = chat !== null && CHAT_STATES.concat('reviewing').includes(chat.state) && chat.state !== 'chat';
  const { stopChat } = studio;
  const runningId = running ? chat.id : null;
  useEffect(() => {
    if (!runningId) return;
    // Esc stops the answer, unless it is closing a dialog or menu.
    const onKey = (e: KeyboardEvent) => {
      // The editor and the terminal use Esc themselves.
      if (e.target instanceof Element && e.target.closest('.monaco-editor, .xterm')) return;
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open], .mode__panel, .dp__panel')) void stopChat(runningId);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [runningId, stopChat]);

  const canSubmit = draft.trim().length > 0 && slash === null && (step === 'reply' || step === 'answering' || step === 'revise' || (starting && repoIds.length > 0));
  const submit = async () => {
    if (!canSubmit) return;
    const text = draft;
    if (step === 'answering') {
      studio.enqueue(chat!.id, text.trim());
      return onDraftChange('');
    }
    const ok =
      step === 'chat'
        ? await studio.startChat(text, repoIds, mode.permission, mode.preset, role)
        : step === 'reply'
          ? await studio.sendChat(chat!.id, text)
          : step === 'create'
            ? await studio.createTask(text, repoIds, prefs.responseLanguage, mode)
            : await studio.revise(task!.id, text);
    if (ok) onDraftChange('');
  };
  // "@" suggests files of the repositories this message is about; only names are inserted, never content.
  const [caret, setCaret] = useState(0);
  const [picked, setPicked] = useState(0);
  const [hidden, setHidden] = useState('');
  const [paths, setPaths] = useState<{ insert: string; path: string }[]>([]);
  const token = /(?:^|\s)@([^\s@]*)$/.exec(draft.slice(0, caret))?.[1];
  const mentioning = token !== undefined && step !== 'busy' && hidden !== `${caret}:${token}`;
  const scope = (chat ?? (step === 'revise' ? task : null))?.repoIds ?? repoIds;
  const scopeKey = scope.join();
  useEffect(() => {
    if (!mentioning) return;
    let live = true;
    void Promise.all(
      scope.map((id, i) =>
        window.synapse.request('files.paths', { repoId: id }).then(
          (list) => list.map((path) => ({ path, insert: i === 0 ? path : `${studio.repos.find((r) => r.id === id)?.path}/${path}` })),
          () => [],
        ),
      ),
    ).then((all) => live && setPaths(all.flat()));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mentioning, scopeKey]);
  const files = useMemo(() => (mentioning ? fuzzyFind(token, paths, (p) => p.path, 8) : []), [mentioning, token, paths]);
  const insert = (file: { insert: string }) => {
    const start = caret - token!.length;
    const next = `${draft.slice(0, start)}${file.insert} ${draft.slice(caret).replace(/^ /, '')}`;
    const at = start + file.insert.length + 1;
    onDraftChange(next);
    setCaret(at);
    setPicked(0);
    requestAnimationFrame(() => (document.getElementById('composer-input') as HTMLTextAreaElement | null)?.setSelectionRange(at, at));
  };
  const action = step === 'answering' ? t('composer.queue') : step === 'revise' ? t('composer.revise') : step === 'create' || step === 'busy' ? t('composer.create') : t('composer.send');

  return (
    <form
      className="composer"
      aria-label={t('composer.label')}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {slash !== null && (
        <SlashMenu
          query={slash}
          onPick={(intent) => {
            pickKind(intent === 'chat' ? 'chat' : 'task');
            if (intent !== 'chat') setMode((m) => ({ ...m, intent }));
            onDraftChange('');
          }}
        />
      )}
      {files.length > 0 && (
        <ul className="slash mention" role="listbox" aria-label={t('mention.label')}>
          {files.map((f, i) => (
            <li key={f.insert} role="option" aria-selected={i === picked}>
              <button type="button" className="slash__item" onMouseDown={(e) => e.preventDefault()} onClick={() => insert(f)}>
                <FileIcon name={f.path.split('/').pop()!} />
                {f.path.split('/').pop()}
                <span className="palette__path">{f.path.split('/').slice(0, -1).join('/')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {chat && studio.queue.length > 0 && (
        <ul className="queue" aria-label={t('queue.label')}>
          {studio.queue.map((text, i) => (
            <li key={i}>
              <span className="queue__text">{text}</span>
              <button type="button" className="icon-button icon-button--tiny" onClick={() => studio.dequeue(chat.id, i)} aria-label={t('queue.remove')} title={t('queue.remove')}>
                <Icon name="close" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {starting && (
        <div className="composer__top">
          <div className="kind" role="radiogroup" aria-label={t('composer.kind')}>
            {(['chat', 'task'] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} className="kind__option" title={t(`composer.kindHint.${k}`)} onClick={() => pickKind(k)}>
                {t(`composer.kind.${k}`)}
              </button>
            ))}
          </div>
          {step === 'chat' && (
            <label className="composer__field composer__role" title={t('composer.role')}>
              <span className="sr-only">{t('composer.role')}</span>
              <RoleMark id={role} size={18} />
              <select
                value={role}
                onChange={(e) => {
                  setRole(e.target.value as DeveloperRole);
                  localStorage.setItem(ROLE_KEY, e.target.value);
                }}
              >
                {DEVELOPER_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {t(`team.${r}`)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {studio.repos.length > 1 && (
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
        </div>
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
        placeholder={step === 'revise' ? t('composer.revisePlaceholder') : chatting ? chat ? t('composer.replyPlaceholder') : t('composer.chatPlaceholder', { role: t(`team.${role}`) }) : t('composer.placeholder')}
        onChange={(event) => {
          onDraftChange(event.target.value);
          setCaret(event.target.selectionStart);
          setPicked(0);
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onKeyDown={(event) => {
          if (files.length > 0) {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              return setPicked((n) => (n + (event.key === 'ArrowDown' ? 1 : -1) + files.length) % files.length);
            }
            if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) {
              event.preventDefault();
              return insert(files[picked] ?? files[0]!);
            }
            if (event.key === 'Escape') {
              event.preventDefault();
              return setHidden(`${caret}:${token}`);
            }
          }
          if (event.key === 'Tab' && event.shiftKey && chatting) {
            event.preventDefault();
            setPermission(nextPermission(permission));
          }
          // Enter sends, Shift+Enter adds a line. Enter that confirms an input-method choice does neither.
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void submit();
          }
        }}
      />
      <div className="composer__bar">
        {step === 'create' && <ModeOptions mode={mode} onChange={setMode} />}
        {chatting && (
          <ChatOptions
            permission={permission}
            preset={chat?.mode.preset ?? mode.preset}
            onPermission={setPermission}
            onPreset={(preset) => (chat ? void studio.chatOptions(chat.id, { preset }) : setMode((m) => ({ ...m, preset })))}
          />
        )}
        <label className="composer__field composer__language" title={`${t('response.label')}. ${t('response.hint')}`}>
          <span className="sr-only">{t('response.label')}</span>
          <Icon name="globe" size={14} />
          {prefs.responseLanguage !== 'follow' && <span aria-hidden="true">{prefs.responseLanguage.toUpperCase()}</span>}
          <select value={prefs.responseLanguage} onChange={(event) => void onPrefsChange({ responseLanguage: event.target.value as ResponseLanguage })}>
            <option value="follow">{t('response.follow')}</option>
            <option value="tr" lang="tr">
              {LOCALE_NAMES.tr}
            </option>
            <option value="en" lang="en">
              {LOCALE_NAMES.en}
            </option>
          </select>
        </label>
        <span className="hint composer__hint">{step === 'busy' && task && ACTIVE_STATES.includes(task.state) ? t('composer.busy') : ''}</span>
        {running && !draft.trim() ? (
          <button type="button" className="send send--stop" onClick={() => void stopChat(chat.id)} aria-label={t('chat.stop')} title={`${t('chat.stop')} (Esc)`}>
            <Icon name="stop" size={14} />
          </button>
        ) : (
          <button type="submit" className="send" disabled={!canSubmit} aria-describedby={canSubmit ? undefined : 'send-disabled'} aria-label={action} title={`${action} (↩)`}>
            <Icon name="arrowUp" size={16} />
          </button>
        )}
        <span id="send-disabled" className="sr-only">
          {t('composer.sendDisabled')}
        </span>
      </div>
    </form>
  );
}
