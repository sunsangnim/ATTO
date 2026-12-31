import { contextBridge, ipcRenderer } from 'electron';
import type { AgentId, AgentInfo, AgentLimit, AgentSetting, AgentUpdate, Answer, AppEvent, AppState, GitStatus, Group, Phase, Project, Request, Room, SshServer, Task, TerminalInfo, Upload, VoiceStatus } from '../core/types';

const api = {
  state: (): Promise<AppState> => ipcRenderer.invoke('state'),
  addProject: (): Promise<Project | null> => ipcRenderer.invoke('project:add'),
  setProject: (id: string, p: { groupId?: string | null }): Promise<void> => ipcRenderer.invoke('project:set', id, p),
  moveItem: (id: string, target: string | null, after: boolean): Promise<void> => ipcRenderer.invoke('item:move', id, target, after),
  removeProject: (id: string): Promise<void> => ipcRenderer.invoke('project:remove', id),
  addGroup: (projectId?: string): Promise<Group> => ipcRenderer.invoke('group:add', projectId),
  setGroup: (id: string, p: { name?: string; collapsed?: boolean }): Promise<void> => ipcRenderer.invoke('group:set', id, p),
  removeGroup: (id: string): Promise<void> => ipcRenderer.invoke('group:remove', id),
  createRoom: (projectId: string | null): Promise<Room> => ipcRenderer.invoke('room:create', projectId),
  openRoom: (id: string): Promise<{ room: Room; running: boolean; typing: AgentId[]; phase: Phase | null }> => ipcRenderer.invoke('room:open', id),
  deleteRoom: (id: string): Promise<void> => ipcRenderer.invoke('room:delete', id),
  send: (id: string, text: string, files: Upload[], mode: 'meeting' | 'chat', tools: boolean): Promise<void> => ipcRenderer.invoke('send', id, text, files, mode, tools),
  stop: (id: string): Promise<void> => ipcRenderer.invoke('stop', id),
  limit: (agent: AgentId): Promise<AgentLimit> => ipcRenderer.invoke('limit', agent),
  setAvatar: (who: AgentId | 'user', file: Upload | null): Promise<void> => ipcRenderer.invoke('avatar', who, file),
  showMinutes: (id: string): Promise<void> => ipcRenderer.invoke('minutes', id),
  setChrome: (id: string, on: boolean): Promise<void> => ipcRenderer.invoke('room:chrome', id, on),
  voice: {
    status: (): Promise<VoiceStatus> => ipcRenderer.invoke('voice:status'),
    download: (): Promise<void> => ipcRenderer.invoke('voice:download'),
    warm: (): Promise<void> => ipcRenderer.invoke('voice:warm'),
    transcribe: (sound: Float32Array): Promise<string> => ipcRenderer.invoke('voice:transcribe', sound),
  },
  term: {
    open: (projectId: string | null, shell: TerminalInfo['shell']): Promise<TerminalInfo> => ipcRenderer.invoke('term:open', projectId, shell),
    ready: (id: string): Promise<string> => ipcRenderer.invoke('term:ready', id),
    write: (id: string, data: string): Promise<void> => ipcRenderer.invoke('term:write', id, data),
    resize: (id: string, cols: number, rows: number): Promise<void> => ipcRenderer.invoke('term:resize', id, cols, rows),
    close: (id: string): Promise<void> => ipcRenderer.invoke('term:close', id),
  },
  requests: (): Promise<Request[]> => ipcRenderer.invoke('requests'),
  answer: (id: string, a: Answer): Promise<void> => ipcRenderer.invoke('answer', id, a),
  agents: (again = false): Promise<AgentInfo[]> => ipcRenderer.invoke('agents', again),
  setAgent: (agent: AgentId, s: AgentSetting): Promise<void> => ipcRenderer.invoke('agent:set', agent, s),
  setPrefs: (p: Partial<Pick<AppState, 'chatWith' | 'theme' | 'panel' | 'nav' | 'suggest'>>): Promise<void> => ipcRenderer.invoke('prefs', p),
  apiModels: (url: string, key: string): Promise<string[]> => ipcRenderer.invoke('custom:models', url, key),
  addAgent: (a: { name: string; url: string; key: string; model: string }): Promise<void> => ipcRenderer.invoke('custom:add', a),
  removeAgent: (id: AgentId): Promise<void> => ipcRenderer.invoke('custom:remove', id),
  updates: (): Promise<AgentUpdate[]> => ipcRenderer.invoke('updates'),
  updateAgent: (agent: AgentId): Promise<void> => ipcRenderer.invoke('agent:update', agent),
  login: (agent: AgentId): Promise<void> => ipcRenderer.invoke('agent:login', agent),
  addServer: (s: Omit<SshServer, 'id'>): Promise<void> => ipcRenderer.invoke('ssh:add', s),
  pickKey: (): Promise<string | null> => ipcRenderer.invoke('ssh:key'),
  removeServer: (id: string): Promise<void> => ipcRenderer.invoke('ssh:remove', id),
  editTask: (room: string, id: string, p: Pick<Task, 'title' | 'detail' | 'assignee' | 'dependsOn'>): Promise<void> => ipcRenderer.invoke('task:edit', room, id, p),
  removeTask: (room: string, id: string): Promise<void> => ipcRenderer.invoke('task:remove', room, id),
  approve: (room: string): Promise<void> => ipcRenderer.invoke('task:approve', room),
  stopTask: (room: string, id: string): Promise<void> => ipcRenderer.invoke('task:stop', room, id),
  handoff: (room: string, id: string, to: AgentId, note: string): Promise<void> => ipcRenderer.invoke('task:handoff', room, id, to, note),
  merge: (room: string, id: string): Promise<void> => ipcRenderer.invoke('task:merge', room, id),
  discard: (room: string, id: string): Promise<void> => ipcRenderer.invoke('task:discard', room, id),
  diff: (room: string, id: string): Promise<string> => ipcRenderer.invoke('task:diff', room, id),
  git: {
    status: (p: string): Promise<GitStatus> => ipcRenderer.invoke('git:status', p),
    init: (p: string): Promise<void> => ipcRenderer.invoke('git:init', p),
    commit: (p: string, paths: string[], message: string): Promise<void> => ipcRenderer.invoke('git:commit', p, paths, message),
    push: (p: string): Promise<void> => ipcRenderer.invoke('git:push', p),
    pull: (p: string): Promise<void> => ipcRenderer.invoke('git:pull', p),
    connect: (p: string, url: string): Promise<void> => ipcRenderer.invoke('git:connect', p, url),
    create: (p: string, name: string, isPublic: boolean): Promise<void> => ipcRenderer.invoke('git:create', p, name, isPublic),
  },
  onEvent: (fn: (e: AppEvent) => void) => {
    const listener = (_: unknown, e: AppEvent) => fn(e);
    ipcRenderer.on('event', listener);
    return () => { ipcRenderer.off('event', listener); };
  },
};
export type Api = typeof api;
contextBridge.exposeInMainWorld('api', api);
