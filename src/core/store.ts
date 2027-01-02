import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { APPROVALS, AGENTS, AGENT_NAME, BUILTIN, registerAgents, type AgentId, type AgentSetting, type AppState, type Attachment, type CustomAgent, type Group, type Project, type Room, type SshServer, type Upload } from './types';

const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp']);
const MAX_FILE = 25 * 1024 * 1024;
const ID = /^[0-9a-f-]{36}$/;

/** 목록에서 하나를 다른 것의 앞이나 뒤로 옮긴다. 목록에 없던 것이면 끼워 넣는다 */
function place<T>(list: T[], item: T, target: T, after: boolean): T[] {
  if (item === target) return list;
  const rest = list.filter((x) => x !== item);
  const at = rest.indexOf(target);
  return at < 0 ? [...rest, item] : rest.toSpliced(at + (after ? 1 : 0), 0, item);
}

/** key는 윈도우 계정으로 암호화한 값이고 화면에는 보내지 않는다 */
export type SavedAgent = CustomAgent & { key?: string };

export interface Unseen { what: string; id: string }
export class Store {
  private projects: Project[] = [];
  private groups: Group[] = [];
  private top: string[] = [];
  panel = true;
  nav = true;
  private avatars: AppState['avatars'] = {};
  agents: Record<AgentId, AgentSetting>;
  custom: SavedAgent[];
  servers: SshServer[];
  chatWith: AppState['chatWith'];
  approval: AppState['approval'];
  /** 폴더마다, 사용자가 보지 않은 채 AI가 고친 것. 다음 명령을 사용자가 허용하면 지운다 */
  unseen: Record<string, Unseen[]>;
  theme: AppState['theme'];
  suggest: boolean;
  private rooms = new Map<string, Room>();

  constructor(readonly root: string) {
    for (const d of ['rooms', 'attachments', 'avatars', 'minutes', 'empty', 'worktrees', 'tools']) mkdirSync(join(root, d), { recursive: true });
    const settings = this.read(join(root, 'settings.json'));
    this.projects = settings?.projects ?? [];
    this.groups = settings?.groups ?? [];
    this.top = settings?.top ?? [];
    this.sortTop();
    this.panel = settings?.panel ?? true;
    this.nav = settings?.nav ?? true;
    this.avatars = settings?.avatars ?? {};
    this.servers = settings?.servers ?? [];
    this.chatWith = settings?.chatWith ?? 'claude';
    this.approval = APPROVALS.includes(settings?.approval) ? settings.approval : 'ask';
    // 0.1.26은 글자만 저장했다
    this.unseen = Object.fromEntries(Object.entries(settings?.unseen ?? {}).map(([k, v]) => [k, (v as (string | Unseen)[]).map((x) => (typeof x === 'string' ? { what: x, id: '' } : x))]));
    this.theme = settings?.theme ?? 'system';
    this.suggest = settings?.suggest ?? true;
    this.custom = settings?.custom ?? [];
    registerAgents(this.custom);
    this.agents = Object.fromEntries(AGENTS.map((a) => [a, { enabled: true, model: '', effort: '', ...settings?.agents?.[a] }]));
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

  /** 빠진 것은 뒤에 붙이고 없어진 것은 뺀다 */
  private sortTop() {
    const ids = [...this.groups.map((g) => g.id), ...this.projects.filter((p) => !p.groupId).map((p) => p.id)];
    this.top = [...new Set([...this.top.filter((id) => ids.includes(id)), ...ids])];
  }

  saveSettings() {
    this.sortTop();
    this.write(join(this.root, 'settings.json'), { projects: this.projects, groups: this.groups, top: this.top, panel: this.panel, nav: this.nav, avatars: this.avatars, agents: this.agents, custom: this.custom, servers: this.servers, chatWith: this.chatWith, approval: this.approval, unseen: this.unseen, theme: this.theme, suggest: this.suggest });
  }

  /** 같은 것을 또 고치면 새 번호를 붙인다. 사용자가 본 것은 앞의 수정이기 때문이다 */
  addUnseen(cwd: string, what: string) {
    this.unseen[cwd] = [...(this.unseen[cwd] ?? []).filter((x) => x.what !== what), { what, id: randomUUID() }];
    this.saveSettings();
  }

  /** 사용자에게 보여 준 것만 지운다 */
  clearUnseen(cwd: string, shown: Unseen[]) {
    const left = (this.unseen[cwd] ?? []).filter((x) => !shown.some((y) => y.what === x.what && y.id === x.id));
    if (left.length) this.unseen[cwd] = left; else delete this.unseen[cwd];
    this.saveSettings();
  }

  state(): AppState {
    const projects = this.projects.filter((p) => !p.hidden);
    const rooms = [...this.rooms.values()].filter((r) => !this.project(r.projectId)?.hidden).map(({ messages: _m, tasks: _t, chrome: _c, summary: _s, ...r }) => r).sort((a, b) => b.updatedAt - a.updatedAt);
    return { projects, groups: this.groups, top: this.top.filter((id) => !this.project(id)?.hidden), panel: this.panel, nav: this.nav, rooms, avatars: this.avatars, agents: this.agents, custom: this.custom.map(({ key: _k, ...c }) => c), servers: this.servers, chatWith: this.chatWith, approval: this.approval, theme: this.theme, suggest: this.suggest };
  }

  /** 뺐던 이름을 다시 추가하면 지난 대화와 이어진다 */
  addAgent(a: { name: string; url: string; key?: string; model: string }): SavedAgent {
    const name = a.name.trim().slice(0, 30);
    if (!name || /[@\p{Cc}]/u.test(name)) throw new Error('이름을 확인해 주세요');
    const taken = [...AGENTS, ...AGENTS.map((x) => AGENT_NAME[x]), 'user', 'all', '모두', '사용자', '나', '안내'];
    if (taken.some((x) => x.toLowerCase() === name.toLowerCase())) throw new Error('이미 있는 이름이에요. 다른 이름을 적어 주세요');
    const old = this.custom.find((c) => c.name.toLowerCase() === name.toLowerCase());
    const last = Math.max(0, ...this.custom.map((c) => Number(c.id.slice(3)) || 0));
    const c: SavedAgent = { id: old?.id ?? `ai-${last + 1}`, name, url: a.url, ...(a.key ? { key: a.key } : {}) };
    this.custom = [...this.custom.filter((x) => x !== old), c];
    this.agents[c.id] = { enabled: true, model: a.model, effort: '' };
    registerAgents(this.custom);
    this.saveSettings();
    return c;
  }

  /** 키와 주소는 지우고 이름만 남긴다 */
  removeAgent(id: AgentId) {
    const c = this.custom.find((x) => x.id === id && !x.removed);
    if (!c) throw new Error('없는 AI예요');
    this.custom = this.custom.map((x) => (x === c ? { id, name: c.name, url: '', removed: true } : x));
    delete this.agents[id];
    if (this.chatWith === id) this.chatWith = BUILTIN[0];
    registerAgents(this.custom);
    this.saveSettings();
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

  setProject(id: string, p: { groupId?: string | null }) {
    const project = this.known(id);
    if (p.groupId !== undefined && p.groupId !== (project.groupId ?? null)) {
      if (p.groupId === null) {
        // 있던 그룹 바로 아래로 나온다
        this.top = place(this.top, id, project.groupId!, true);
        delete project.groupId;
      } else {
        // 들어간 그룹의 맨 아래에 둔다
        project.groupId = this.group(p.groupId).id;
        this.projects = [...this.projects.filter((x) => x !== project), project];
      }
    }
    this.saveSettings();
  }

  /** 프로젝트나 그룹을 다른 항목의 앞이나 뒤로 옮긴다. 대상이 없으면 맨 바깥의 끝으로 간다 */
  moveItem(id: string, targetId: string | null, after: boolean) {
    if (id === targetId) return;
    const project = this.project(id);
    if (!project) this.group(id);
    const target = this.project(targetId);
    if (targetId && !target) this.group(targetId);
    if (project && target?.groupId) {
      project.groupId = target.groupId;
      this.projects = place(this.projects, project, target, after);
    } else {
      if (project) delete project.groupId;
      const beside = target?.groupId ?? targetId;
      if (beside !== id) this.top = beside ? place(this.top, id, beside, after) : [...this.top.filter((x) => x !== id), id];
    }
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

  /** 새 그룹은 눈에 띄게 맨 위에 둔다. 프로젝트를 주면 그 자리에 만들고 안에 넣는다 */
  addGroup(projectId?: string): Group {
    const g: Group = { id: randomUUID(), name: '새 그룹' };
    const project = projectId ? this.known(projectId) : undefined;
    this.groups.push(g);
    this.top = project ? place(this.top, g.id, project.groupId ?? project.id, !!project.groupId) : [g.id, ...this.top];
    if (project) project.groupId = g.id;
    this.saveSettings();
    return g;
  }

  setGroup(id: string, p: { name?: string; collapsed?: boolean }) {
    const g = this.group(id);
    if (p.name !== undefined) g.name = String(p.name).trim().slice(0, 40) || g.name;
    if (p.collapsed !== undefined) g.collapsed = !!p.collapsed;
    this.saveSettings();
  }

  /** 그룹만 푼다. 안에 있던 프로젝트는 그 자리에 남는다 */
  removeGroup(id: string) {
    const inside = this.projects.filter((p) => p.groupId === id);
    this.top = this.top.flatMap((x) => (x === id ? inside.map((p) => p.id) : [x]));
    for (const p of inside) delete p.groupId;
    this.groups = this.groups.filter((g) => g.id !== id);
    this.saveSettings();
  }

  /** 새로 쓴 프로젝트가 보이게 접힌 그룹을 편다 */
  private reveal(projectId: string | null) {
    const g = this.groups.find((x) => x.id === this.project(projectId)?.groupId);
    if (!g?.collapsed) return;
    g.collapsed = false;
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
    if (![...AGENTS, 'user'].includes(who)) throw new Error('잘못된 대상이에요');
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
