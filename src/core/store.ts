import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { AGENTS, AGENT_NAME, type AgentId, type AgentSetting, type AppState, type Attachment, type Group, type Project, type Room, type SshServer, type Upload } from './types';

const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp']);
const MAX_FILE = 25 * 1024 * 1024;
const ID = /^[0-9a-f-]{36}$/;

/** 목록에서 하나를 다른 것의 앞이나 뒤로 옮긴다 */
function place<T extends { id: string }>(list: T[], id: string, targetId: string, after: boolean): T[] {
  const item = list.find((x) => x.id === id);
  if (!item || id === targetId) return list;
  const rest = list.filter((x) => x !== item);
  const at = rest.findIndex((x) => x.id === targetId);
  return at < 0 ? list : rest.toSpliced(at + (after ? 1 : 0), 0, item);
}

export class Store {
  private projects: Project[] = [];
  private groups: Group[] = [];
  looseCollapsed = false;
  private avatars: AppState['avatars'] = {};
  agents: Record<AgentId, AgentSetting>;
  servers: SshServer[];
  chatWith: AppState['chatWith'];
  theme: AppState['theme'];
  private rooms = new Map<string, Room>();

  constructor(readonly root: string) {
    for (const d of ['rooms', 'attachments', 'avatars', 'minutes', 'empty', 'worktrees', 'tools']) mkdirSync(join(root, d), { recursive: true });
    const settings = this.read(join(root, 'settings.json'));
    this.projects = settings?.projects ?? [];
    this.groups = settings?.groups ?? [];
    this.looseCollapsed = !!settings?.looseCollapsed;
    this.avatars = settings?.avatars ?? {};
    this.servers = settings?.servers ?? [];
    this.chatWith = settings?.chatWith ?? 'claude';
    this.theme = settings?.theme ?? 'system';
    this.agents = Object.fromEntries(AGENTS.map((a) => [a, { enabled: true, model: '', effort: '', ...settings?.agents?.[a] }])) as Record<AgentId, AgentSetting>;
    for (const f of readdirSync(join(root, 'rooms')).filter((n) => n.endsWith('.json'))) {
      const room = this.read(join(root, 'rooms', f)) as Room | null;
      if (!room?.id) continue;
      for (const t of room.tasks) {
        t.status ??= 'todo';
        // 앱이 꺼지면서 끊긴 작업은 이어서 할 수 있게 멈춤으로 둔다
        if (t.status === 'running' || t.status === 'review') Object.assign(t, { status: 'failed', error: '앱이 꺼져서 중단됐어요' });
      }
      this.rooms.set(room.id, room);
    }
  }

  private read(path: string): any | null {
    try { return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null; } catch { return null; }
  }

  // 쓰는 도중 꺼져도 원본이 깨지지 않게 임시 파일을 거친다
  private write(path: string, value: unknown) {
    writeFileSync(`${path}.tmp`, JSON.stringify(value, null, 2));
    renameSync(`${path}.tmp`, path);
  }

  saveSettings() { this.write(join(this.root, 'settings.json'), { projects: this.projects, groups: this.groups, looseCollapsed: this.looseCollapsed, avatars: this.avatars, agents: this.agents, servers: this.servers, chatWith: this.chatWith, theme: this.theme }); }

  state(): AppState {
    const projects = this.projects.filter((p) => !p.hidden);
    const rooms = [...this.rooms.values()].filter((r) => !this.project(r.projectId)?.hidden).map(({ messages: _m, tasks: _t, chrome: _c, ...r }) => r).sort((a, b) => b.updatedAt - a.updatedAt);
    return { projects, groups: this.groups, looseCollapsed: this.looseCollapsed, rooms, avatars: this.avatars, agents: this.agents, servers: this.servers, chatWith: this.chatWith, theme: this.theme };
  }

  addProject(path: string): Project {
    const found = this.projects.find((p) => p.path.toLowerCase() === path.toLowerCase());
    if (found) {
      if (found.hidden) { delete found.hidden; this.saveSettings(); }
      return found;
    }
    const project = { id: randomUUID(), name: basename(path) || path, path };
    this.projects.push(project);
    this.saveSettings();
    return project;
  }

  project(id: string | null): Project | undefined { return this.projects.find((p) => p.id === id); }

  private known(id: string): Project {
    const p = this.project(id);
    if (!p) throw new Error('프로젝트를 찾을 수 없어요');
    return p;
  }

  setProject(id: string, p: { groupId?: string | null; collapsed?: boolean }) {
    const project = this.known(id);
    if (p.groupId !== undefined && p.groupId !== (project.groupId ?? null)) {
      // 새로 들어간 곳의 맨 아래에 둔다
      this.projects = [...this.projects.filter((x) => x !== project), project];
      if (p.groupId === null) delete project.groupId;
      else project.groupId = this.group(p.groupId).id;
    }
    if (p.collapsed !== undefined) project.collapsed = !!p.collapsed;
    this.saveSettings();
  }

  /** 다른 프로젝트의 앞이나 뒤로 옮긴다. 그 프로젝트가 있는 그룹으로 들어간다 */
  moveProject(id: string, targetId: string, after: boolean) {
    const project = this.known(id);
    const { groupId } = this.known(targetId);
    if (groupId) project.groupId = groupId; else delete project.groupId;
    this.projects = place(this.projects, id, targetId, after);
    this.saveSettings();
  }

  moveGroup(id: string, targetId: string, after: boolean) {
    this.groups = place(this.groups, this.group(id).id, this.group(targetId).id, after);
    this.saveSettings();
  }

  roomsOf(projectId: string): Room[] { return [...this.rooms.values()].filter((r) => r.projectId === projectId); }

  /** 목록에서만 뺀다. 폴더와 대화는 남는다 */
  hideProject(id: string) {
    this.known(id).hidden = true;
    this.saveSettings();
  }

  private group(id: string): Group {
    const g = this.groups.find((x) => x.id === id);
    if (!g) throw new Error('그룹을 찾을 수 없어요');
    return g;
  }

  addGroup(): Group {
    const g = { id: randomUUID(), name: '새 그룹' };
    this.groups.push(g);
    this.saveSettings();
    return g;
  }

  setGroup(id: string, p: { name?: string; collapsed?: boolean }) {
    const g = this.group(id);
    if (p.name !== undefined) g.name = String(p.name).trim().slice(0, 40) || g.name;
    if (p.collapsed !== undefined) g.collapsed = !!p.collapsed;
    this.saveSettings();
  }

  /** 그룹만 푼다. 안에 있던 프로젝트는 그룹 밖으로 나온다 */
  removeGroup(id: string) {
    this.groups = this.groups.filter((g) => g.id !== id);
    for (const p of this.projects) if (p.groupId === id) delete p.groupId;
    this.saveSettings();
  }

  /** 새로 쓴 대화가 보이게 접힌 곳을 편다 */
  private reveal(projectId: string | null) {
    const p = this.project(projectId);
    const g = this.groups.find((x) => x.id === p?.groupId);
    if (p ? !p.collapsed && !g?.collapsed : !this.looseCollapsed) return;
    if (p) p.collapsed = false; else this.looseCollapsed = false;
    if (g) g.collapsed = false;
    this.saveSettings();
  }

  createRoom(projectId: string | null): Room {
    const now = Date.now();
    const room: Room = { id: randomUUID(), title: '새 대화', projectId: this.project(projectId)?.id ?? null, createdAt: now, updatedAt: now, messages: [], tasks: [] };
    this.rooms.set(room.id, room);
    this.saveRoom(room);
    this.reveal(room.projectId);
    return room;
  }

  room(id: string): Room {
    const room = this.rooms.get(id);
    if (!room) throw new Error('대화방을 찾을 수 없어요');
    return room;
  }

  saveRoom(room: Room) {
    room.updatedAt = Date.now();
    this.write(join(this.root, 'rooms', `${room.id}.json`), room);
  }

  deleteRoom(id: string) {
    if (!ID.test(id)) throw new Error('잘못된 대화방이에요');
    this.rooms.delete(id);
    rmSync(join(this.root, 'rooms', `${id}.json`), { force: true });
    rmSync(this.attachmentDir(id), { recursive: true, force: true });
  }

  attachmentDir(roomId: string) { return join(this.root, 'attachments', roomId); }

  attach(roomId: string, files: Upload[]): Attachment[] {
    const dir = this.attachmentDir(this.room(roomId).id);
    for (const f of files) if (f.data.byteLength > MAX_FILE) throw new Error(`${f.name}: 25MB까지만 첨부할 수 있어요`);
    mkdirSync(dir, { recursive: true });
    return files.map((f) => {
      const id = randomUUID();
      const safe = basename(f.name).replace(/[^\p{L}\p{N}._-]/gu, '_').slice(-80);
      const path = join(dir, `${id.slice(0, 8)}-${safe}`);
      writeFileSync(path, Buffer.from(f.data));
      return { id, name: f.name, path, image: IMAGE.has(extname(safe).toLowerCase()) };
    });
  }

  setAvatar(who: AgentId | 'user', file: Upload | null) {
    if (!['claude', 'codex', 'gemini', 'user'].includes(who)) throw new Error('잘못된 대상이에요');
    if (file) {
      const ext = extname(file.name).toLowerCase();
      if (!IMAGE.has(ext)) throw new Error('이미지 파일만 쓸 수 있어요');
      const path = join(this.root, 'avatars', `${who}-${Date.now()}${ext}`);
      writeFileSync(path, Buffer.from(file.data));
      this.avatars[who] = path;
    } else delete this.avatars[who];
    this.saveSettings();
  }

  saveMinutes(room: Room): string {
    const body = room.messages.map((m) => {
      const name = m.from === 'user' ? '나' : m.from === 'system' ? '안내' : AGENT_NAME[m.from];
      return `## ${name}${m.role ? ` (${m.role})` : ''}\n\n${m.text}`;
    });
    const tasks = room.tasks.map((t) => `- [ ] **${t.title}** (${AGENT_NAME[t.assignee]})${t.dependsOn.length ? `, 선행: ${t.dependsOn.join(', ')}` : ''}\n  ${t.detail.replace(/\n/g, '\n  ')}`);
    const path = join(this.root, 'minutes', `${new Date(room.createdAt).toISOString().slice(0, 10)}-${room.id.slice(0, 8)}.md`);
    writeFileSync(path, [`# ${room.title}`, ...body, ...(tasks.length ? ['## 분담표', tasks.join('\n')] : [])].join('\n\n') + '\n');
    return path;
  }
}
