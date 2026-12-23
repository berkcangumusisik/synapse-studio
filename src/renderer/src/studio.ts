// Renderer-side state for agents, repositories, tasks and their live events.
// Loaded once; afterwards it only follows core events. A language switch never reloads anything.
import { useCallback, useEffect, useState } from 'react';
import type { AgentsSnapshot, CoreEventMessage, ResponseLanguage } from '@shared/types';
import type { AgentStatus, ProviderLimits } from '@shared/agents';
import type { EditDecision, Repository, Task, TaskEvent } from '@shared/tasks';
import type { IndexStatus, Memory } from '@shared/project';
import type { ChatPermission, DeveloperRole, Preset, TaskMode } from '@shared/modes';
import { streamKey } from './office';
import type { DevServerStatus, PrototypeSet } from '@shared/preview';

const MAX_TERMINAL = 200_000;

export interface Studio {
  agents: AgentsSnapshot | null;
  checkingAgents: boolean;
  repos: Repository[];
  tasks: Task[];
  selectedTask: Task | null;
  events: TaskEvent[];
  terminal: string;
  /** Text Claude is writing right now in the selected chat. */
  streaming: string;
  error: string | null;
  indexStatus: Record<string, IndexStatus>;
  /** Latest event of every task, for views that follow all work (the office). */
  latestEvents: Record<string, TaskEvent>;
  servers: Record<string, DevServerStatus>;
  prototypes: PrototypeSet[];
  call<M extends Parameters<typeof window.synapse.request>[0]>(method: M, params: Parameters<typeof window.synapse.request<M>>[1]): Promise<Awaited<ReturnType<typeof window.synapse.request<M>>> | undefined>;
  memories: Memory[];
  clearError(): void;
  reindex(repoId: string): Promise<void>;
  memoryAction<M extends 'memory.create' | 'memory.update' | 'memory.confirm' | 'memory.delete'>(method: M, params: Parameters<typeof window.synapse.request<M>>[1]): Promise<void>;
  exportMemory(): Promise<string | null>;
  selectTask(id: string | null): void;
  refreshAgents(): Promise<void>;
  connectRepo(): Promise<void>;
  cloneRepo(fullName: string): Promise<void>;
  updateRepo(id: string, patch: { testCommand?: string | null }): Promise<void>;
  removeRepo(id: string): Promise<void>;
  createTask(prompt: string, repoIds: string[], responseLanguage: ResponseLanguage, mode?: TaskMode): Promise<boolean>;
  act(action: 'startPlanning' | 'planOnly' | 'approve' | 'cancel' | 'acceptFindings' | 'resume', taskId: string): Promise<void>;
  choosePlan(taskId: string, agent: string): Promise<void>;
  revise(taskId: string, feedback: string): Promise<boolean>;
  startChat(text: string, repoIds: string[], permission: ChatPermission, preset: Preset, role: DeveloperRole): Promise<boolean>;
  sendChat(taskId: string, text: string): Promise<boolean>;
  chatOptions(taskId: string, patch: { permission?: ChatPermission; preset?: Preset }): Promise<void>;
  answerEdit(taskId: string, id: string, decision: EditDecision, feedback?: string): Promise<void>;
  stopChat(taskId: string): Promise<void>;
  reviewChat(taskId: string): Promise<void>;
}

export function useStudio(): Studio {
  const api = window.synapse;
  const [agents, setAgents] = useState<AgentsSnapshot | null>(null);
  const [checkingAgents, setChecking] = useState(false);
  const [repos, setRepos] = useState<Repository[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [events, setEvents] = useState<Record<string, TaskEvent[]>>({});
  const [terminal, setTerminal] = useState<Record<string, string>>({});
  const [streaming, setStreaming] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [indexStatus, setIndexStatus] = useState<Record<string, IndexStatus>>({});
  const [latestEvents, setLatestEvents] = useState<Record<string, TaskEvent>>({});
  const [memories, setMemories] = useState<Memory[]>([]);
  const [servers, setServers] = useState<Record<string, DevServerStatus>>({});
  const [prototypes, setPrototypes] = useState<PrototypeSet[]>([]);

  useEffect(() => {
    void api.request('agents.status', undefined).then(setAgents);
    void api.request('repos.list', undefined).then(setRepos);
    void api.request('tasks.list', undefined).then(setTasks);
    void api.request('index.status', undefined).then((list) => setIndexStatus(Object.fromEntries(list.map((s) => [s.repoId, s]))));
    void api.request('memory.list', undefined).then(setMemories);
    void api.request('servers.list', undefined).then((list) => setServers(Object.fromEntries(list.map((s) => [s.repoId, s]))));
    void api.request('prototypes.list', undefined).then(setPrototypes);
    return api.onCoreEvent((event: CoreEventMessage) => {
      switch (event.topic) {
        case 'index': {
          const status = event.payload as IndexStatus;
          setIndexStatus((prev) => ({ ...prev, [status.repoId]: status }));
          break;
        }
        case 'memory':
          setMemories(event.payload as Memory[]);
          break;
        case 'servers': {
          const status = event.payload as DevServerStatus;
          setServers((prev) => ({ ...prev, [status.repoId]: status }));
          break;
        }
        case 'prototypes': {
          const payload = event.payload as PrototypeSet | { deleted: string };
          if ('deleted' in payload) setPrototypes((prev) => prev.filter((p) => p.id !== payload.deleted));
          else setPrototypes((prev) => [payload, ...prev.filter((p) => p.id !== payload.id)].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
          break;
        }
        case 'agents':
          setAgents((prev) => ({ agents: event.payload as AgentStatus[], limits: prev?.limits ?? {} }));
          break;
        case 'limits':
          setAgents((prev) => ({ agents: prev?.agents ?? [], limits: event.payload as AgentsSnapshot['limits'] }));
          break;
        case 'task': {
          const task = event.payload as Task;
          if (task.state === 'chat') setStreaming((prev) => ({ ...prev, [task.id]: '' }));
          setTasks((prev) => [task, ...prev.filter((t) => t.id !== task.id)].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
          break;
        }
        case 'task_event': {
          const ev = event.payload as TaskEvent;
          if (!ev?.taskId) break;
          if (ev.data.kind !== 'state' && ev.data.kind !== 'usage') {
            const stream = 'stream' in ev.data ? ev.data.stream : undefined;
            setLatestEvents((prev) => ({ ...prev, [ev.taskId]: ev, ...(stream ? { [streamKey(ev.taskId, stream)]: ev } : {}) }));
          }
          // The finished message replaces its live text.
          if (ev.data.kind === 'agent_text') setStreaming((prev) => (prev[ev.taskId] ? { ...prev, [ev.taskId]: '' } : prev));
          setEvents((prev) => (prev[ev.taskId] ? { ...prev, [ev.taskId]: prev[ev.taskId]!.some((e) => e.id === ev.id) ? prev[ev.taskId]! : [...prev[ev.taskId]!, ev] } : prev));
          break;
        }
        case 'chat_delta': {
          const { taskId, chunk } = event.payload as { taskId: string; chunk: string };
          setStreaming((prev) => ({ ...prev, [taskId]: (prev[taskId] ?? '') + chunk }));
          break;
        }
        case 'terminal': {
          const { taskId, chunk } = event.payload as { taskId: string; chunk: string };
          setTerminal((prev) => ({ ...prev, [taskId]: ((prev[taskId] ?? '') + chunk).slice(-MAX_TERMINAL) }));
          break;
        }
      }
    });
  }, [api]);

  const guard = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      setError(null);
      return await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err));
      return undefined;
    }
  }, []);

  /** Shows a task that was just created and loads the events that arrived before it was selected. */
  const show = useCallback(
    (task: Task) => {
      setTasks((prev) => [prev.find((t) => t.id === task.id) ?? task, ...prev.filter((t) => t.id !== task.id)]);
      setSelectedId(task.id);
      setEvents((prev) => ({ ...prev, [task.id]: prev[task.id] ?? [] }));
      void api.request('tasks.events', { taskId: task.id }).then((list) => setEvents((prev) => ({ ...prev, [task.id]: mergeEvents(prev[task.id] ?? [], list) })));
    },
    [api],
  );

  const selectTask = useCallback(
    (id: string | null) => {
      setSelectedId(id);
      if (id && !events[id]) void api.request('tasks.events', { taskId: id }).then((list) => setEvents((prev) => ({ ...prev, [id]: list })));
    },
    [api, events],
  );

  return {
    agents,
    checkingAgents,
    repos,
    tasks,
    selectedTask: tasks.find((t) => t.id === selectedId) ?? null,
    events: selectedId ? (events[selectedId] ?? []) : [],
    terminal: selectedId ? (terminal[selectedId] ?? '') : '',
    streaming: selectedId ? (streaming[selectedId] ?? '') : '',
    error,
    indexStatus,
    latestEvents,
    memories,
    servers,
    prototypes,
    call: (method, params) => guard(() => api.request(method, params as never)) as never,
    clearError: () => setError(null),
    async reindex(repoId) {
      await guard(() => api.request('index.update', { repoId }));
    },
    async memoryAction(method, params) {
      await guard(() => api.request(method, params as never));
    },
    exportMemory: async () => (await guard(() => api.exportMemory())) ?? null,
    selectTask,
    async refreshAgents() {
      setChecking(true);
      await guard(async () => setAgents(await api.request('agents.refresh', undefined)));
      setChecking(false);
    },
    async connectRepo() {
      const repo = await guard(() => api.pickRepository());
      if (repo) setRepos((prev) => [...prev.filter((r) => r.id !== repo.id), repo]);
    },
    async cloneRepo(fullName) {
      // Errors go to the dialog, which shows them next to the list.
      const repo = await api.github.clone(fullName);
      setRepos((prev) => [...prev.filter((r) => r.id !== repo.id), repo]);
    },
    async updateRepo(id, patch) {
      const repo = await guard(() => api.request('repos.update', { id, ...patch }));
      if (repo) setRepos((prev) => prev.map((r) => (r.id === id ? repo : r)));
    },
    async removeRepo(id) {
      await guard(() => api.request('repos.remove', { id }));
      setRepos((prev) => prev.filter((r) => r.id !== id));
    },
    async createTask(prompt, repoIds, responseLanguage, mode) {
      const task = await guard(() => api.request('tasks.create', { prompt, repoIds, responseLanguage, mode }));
      if (!task) return false;
      show(task);
      return true;
    },
    async startChat(text, repoIds, permission, preset, role) {
      const task = await guard(() => api.request('chat.start', { text, repoIds, permission, preset, role }));
      if (task) show(task);
      return Boolean(task);
    },
    async sendChat(taskId, text) {
      return (await guard(() => api.request('chat.send', { taskId, text }))) !== undefined;
    },
    async chatOptions(taskId, patch) {
      await guard(() => api.request('chat.options', { taskId, ...patch }));
    },
    async answerEdit(taskId, id, decision, feedback) {
      await guard(() => api.request('chat.answer', { taskId, id, decision, feedback }));
    },
    async stopChat(taskId) {
      await guard(() => api.request('chat.stop', { taskId }));
    },
    async reviewChat(taskId) {
      await guard(() => api.request('chat.review', { taskId }));
    },
    async act(action, taskId) {
      await guard(() => api.request(`tasks.${action}`, { taskId }));
    },
    async choosePlan(taskId, agent) {
      await guard(() => api.request('tasks.choosePlan', { taskId, agent }));
    },
    async revise(taskId, feedback) {
      return (await guard(() => api.request('tasks.revise', { taskId, feedback }))) !== undefined;
    },
  };
}

function mergeEvents(a: TaskEvent[], b: TaskEvent[]): TaskEvent[] {
  const byId = new Map([...a, ...b].map((e) => [e.id, e]));
  return [...byId.values()].sort((x, y) => x.id - y.id);
}

export type { ProviderLimits };
