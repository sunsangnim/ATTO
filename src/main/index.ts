import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, net, Notification, protocol, safeStorage, screen, session, shell } from 'electron';
import { ask } from '../core/agents';
import { askApi, cleanUrl, listModels, type Api } from '../core/api';
import { readLimit } from '../core/limits';
import * as git from '../core/git';
import { agentInfo, openLogin } from '../core/info';
import { filesFrom, meetingStart } from '../core/context';
import { chat, meeting } from '../core/meeting';
import { Browser } from '../core/browser';
import { classify, decide, isAllowed, judgePrompt } from '../core/approve';
import { cleanSuggestion, lightSetting, suggestPrompt } from '../core/suggest';
import { Store } from '../core/store';
import { openTools, sshArgs, sshRun, type Gate, type ToolOptions } from '../core/tools';
import { APPROVALS, AGENTS, AGENT_NAME, BUILTIN, chatTarget, type AgentId, type AgentInfo, type AgentSetting, type Answer, type AppEvent, type AppState, type Attachment, type Phase, type Request, type Room, type SshServer, type Task, type Upload } from '../core/types';
import { checkUpdate, runUpdate } from '../core/update';
import { tree, Worker } from '../core/work';
import { Terminals } from './terminals';
import { Voice } from './voice';

// 설치판과 npm start가 같은 데이터를 쓰게 폴더를 고정한다
app.setPath('userData', process.env.AI_MEETING_DATA || join(app.getPath('appData'), 'ai-meeting'));
protocol.registerSchemesAsPrivileged([{ scheme: 'media', privileges: { standard: true, secure: true } }, { scheme: 'voice', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

let win: BrowserWindow | null = null;
let store: Store;
interface Running { abort: AbortController; typing: AgentId[]; phase: Phase | null }
const running = new Map<string, Running>();

const emit = (e: AppEvent) => { if (win && !win.isDestroyed()) win.webContents.send('event', e); };
const terminals = new Terminals(emit);
let browser: Browser;
let voice: Voice;
/** 테스트 창을 특정 모니터에만 띄울 때 쓴다 */
function testArea() {
  const label = process.env.AI_MEETING_DISPLAY;
  const area = label && screen.getAllDisplays().find((d) => d.label.includes(label))?.workArea;
  if (label && !area) throw new Error(`모니터를 찾지 못했어요: ${label}`);
  return area || null;
}
const emitState = () => emit({ type: 'state', state: store.state() });

function notify(title: string, body: string) {
  // 시험할 때는 사용자에게 알림을 띄우지 않는다
  if (process.env.AI_MEETING_DISPLAY || win?.isFocused() || !Notification.isSupported()) return;
  const n = new Notification({ title, body });
  n.on('click', () => { win?.show(); win?.focus(); });
  n.show();
}

// ---- 연결된 AI ----
let infos: Promise<AgentInfo[]>;
let known: AgentInfo[] = [];
/** 사용자가 추가한 AI의 접속 정보. CLI로 부르는 AI면 undefined */
function apiOf(agent: AgentId): Api | undefined {
  const c = store.custom.find((x) => x.id === agent && !x.removed);
  if (!c) return undefined;
  let key = '';
  try { if (c.key) key = safeStorage.decryptString(Buffer.from(c.key, 'base64')); } catch { throw new Error(`${c.name}의 저장된 키를 읽지 못했어요. 설정에서 뺐다가 다시 추가해 주세요`); }
  return { url: c.url, key };
}
async function apiInfo(agent: AgentId): Promise<AgentInfo> {
  const info: AgentInfo = { agent, installed: true, loggedIn: false, models: [], efforts: [], base: { model: '', effort: '' } };
  try {
    const now = store.agents[agent].model;
    const ids = await listModels(apiOf(agent)!);
    info.models = [...new Set([...ids, now])].map((id) => ({ id, name: id, efforts: [] }));
    info.loggedIn = true;
  } catch (e) { info.error = (e as Error).message; }
  return info;
}
const refreshInfo = () => (infos = Promise.all(AGENTS.map((a) => (BUILTIN.includes(a) ? agentInfo(a, join(store.root, 'empty')) : apiInfo(a)))).then((r) => (known = r.filter((i) => AGENTS.includes(i.agent)))));
/** 설치, 로그인되어 있고 앱에서 연결을 끊지 않은 AI */
const active = () => known.filter((i) => i.loggedIn && store.agents[i.agent]?.enabled).map((i) => i.agent);

// ---- 사용자 승인과 질문 ----
const requests = new Map<string, { request: Request; done: (a: Answer) => void }>();
const always = new Set<string>();
const emitRequests = () => emit({ type: 'requests', requests: [...requests.values()].map((r) => r.request) });
/** 질문과 답, 승인한 명령을 대화에 남긴다 */
function record(r: Omit<Request, 'id'>, a: Answer, by = '') {
  const room = store.room(r.roomId);
  const add = (from: AgentId | 'user' | 'system', text: string) => room.messages.push({ id: randomUUID(), from, text, at: Date.now() });
  if (r.kind === 'question') { add(r.agent, r.text); if (a.allow) add('user', a.text ?? ''); }
  else add('system', `${by || (a.allow ? '허용' : '거부')} · ${AGENT_NAME[r.agent]} · ${r.kind === 'edit' ? `파일 수정: ${r.where}` : `${r.kind === 'ssh' ? r.where : r.kind === 'site' ? '크롬' : 'PC'}: ${r.text}`}`);
  update(room);
}
const keyOf = (r: Omit<Request, 'id'>) => JSON.stringify([r.roomId, r.agent, r.kind, r.where, r.text]);
/** 사용자가 보지 않은 채 바뀐 것을 폴더별로 적어 둔다. 대화방을 바꾸거나 앱을 다시 켜도 남는다 */
function unseen(cwd: string, what: string) {
  const list = store.unseen[cwd] ?? [];
  if (list.includes(what)) return;
  store.unseen[cwd] = [...list, what];
  store.saveSettings();
}
/** 승인 모드에 따라 묻지 않고 허용하거나 사용자에게 묻는다. cwd는 AI가 일하는 폴더, work는 AI가 파일을 마음대로 고치는 작업이다 */
const gate = async (r: Omit<Request, 'id'>, signal?: AbortSignal, cwd = '', work = false): Promise<Answer> => {
  if (r.kind !== 'question' && always.has(keyOf(r))) return { allow: true };
  const now = () => decide(store.approval, r, work || !!store.unseen[cwd]?.length);
  const how = now();
  // 살펴보는 사이에 모드를 바꿨으면 바꾼 모드를 따른다
  const ok = how === 'allow' || (how === 'judge' && (await judge(r, signal)) && now() !== 'user');
  if (!ok || signal?.aborted) {
    const shown = r.kind === 'command' ? store.unseen[cwd] ?? [] : [];
    const note = shown.length ? `아직 확인하지 않은 변경이 있어요: ${shown.slice(0, 8).join(', ')}${shown.length > 8 ? ` 외 ${shown.length - 8}개` : ''}` : undefined;
    const a = await askUser({ ...r, note }, signal);
    if (a.allow && shown.length) {
      // 카드가 떠 있는 동안 새로 생긴 변경은 남긴다
      const left = (store.unseen[cwd] ?? []).filter((x) => !shown.includes(x));
      if (left.length) store.unseen[cwd] = left; else delete store.unseen[cwd];
      store.saveSettings();
    }
    return a;
  }
  if (r.kind === 'edit') unseen(cwd, r.where);
  // 전체 액세스로 실행한 명령은 무엇을 바꿨는지 아무도 살펴보지 않았다
  else if (r.kind === 'command' && how === 'allow' && !work && classify(r.text, cwd) !== 'safe') unseen(cwd, `명령 ${r.text.slice(0, 60)}`);
  record(r, { allow: true }, how === 'judge' ? '대신 승인' : '자동 허용');
  return { allow: true };
};
/** 안전한지 다른 AI에게 도구 없이 묻는다. 다른 기본 AI가 없으면 같은 기본 AI를 새로 부른다. 추가한 AI는 믿을 수 있는지 몰라서 맡기지 않는다 */
async function judge(r: Omit<Request, 'id'>, signal?: AbortSignal): Promise<boolean> {
  const room = store.room(r.roomId);
  const prompt = judgePrompt(r, room.messages);
  if (!prompt) return false;
  const trusted = active().filter((a) => BUILTIN.includes(a));
  const limit = AbortSignal.timeout(60_000);
  const both = signal ? AbortSignal.any([signal, limit]) : limit;
  for (const by of [...trusted.filter((a) => a !== r.agent), ...trusted.filter((a) => a === r.agent)]) {
    try {
      return isAllowed(await askAgent(by, { room, prompt, cwd: join(store.root, 'empty'), attachments: [], signal: both, tools: false, chrome: false, work: false, plain: true }));
    } catch { if (both.aborted) return false; /* 로그인이나 한도 문제로 답하지 못하면 다음 AI에게 묻는다 */ }
  }
  return false;
}
const askUser: Gate = (r, signal) => new Promise((resolve) => {
  const key = keyOf(r);
  if (signal?.aborted) return resolve({ allow: false, text: '중단했어요' });
  const id = randomUUID();
  const abort = () => done({ allow: false, text: '중단했어요' });
  const done = (a: Answer) => {
    if (!requests.delete(id)) return;
    signal?.removeEventListener('abort', abort);
    if (a.allow && a.always) always.add(key);
    record(r, a);
    emitRequests();
    resolve(a);
  };
  requests.set(id, { request: { ...r, id }, done });
  signal?.addEventListener('abort', abort);
  emitRequests();
  notify(r.kind === 'question' ? '질문이 있어요' : '승인이 필요해요', r.text.slice(0, 120));
});

async function askAgent(agent: AgentId, o: { room: Room; prompt: string; cwd: string; attachments: Attachment[]; signal: AbortSignal; tools: boolean; work: boolean; chrome?: boolean; setting?: AgentSetting; plain?: boolean; edit?: boolean }) {
  const api = apiOf(agent);
  const common = { prompt: o.prompt, cwd: o.cwd, attachments: o.attachments, attachmentDir: o.room.messages.some((m) => m.attachments?.length) ? store.attachmentDir(o.room.id) : undefined, signal: o.signal, setting: o.setting ?? store.agents[agent], work: o.work, plain: o.plain };
  const call = (tools?: ToolOptions) => (api ? askApi(api, common, tools) : ask(agent, common));
  const { room } = o;
  // 검토처럼 도구 없이 부르는 호출에는 크롬도 주지 않는다
  const chrome = !!room.chrome && o.chrome !== false;
  if (!o.tools && !chrome) return call();
  const session = chrome ? browser.session(async (origin) =>
    (await gate({ roomId: room.id, agent, kind: 'site', text: origin, where: '앱 전용 크롬' }, o.signal)).allow) : undefined;
  const share = (png: Buffer, caption: string) => {
    const attachments = store.attach(room.id, [{ name: '캡처.png', data: new Uint8Array(png).buffer }]);
    room.messages.push({ id: randomUUID(), from: agent, text: caption, at: Date.now(), attachments });
    update(room);
  };
  const options: ToolOptions = {
    commands: o.tools, browser: session, share,
    roomId: o.room.id, agent, cwd: o.cwd, work: o.work, askEdits: o.edit, servers: store.servers, gate: (r, signal) => gate(r, signal, o.cwd, o.work), signal: o.signal,
    dir: join(store.root, 'tools'), runtime: { command: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } },
  };
  try {
    if (api) return await call(options);
    const tools = await openTools(options);
    try { return await ask(agent, { ...common, tools: tools.link }); } finally { tools.close(); }
  } finally { await session?.close(); }
}

const update = (room: Room) => { store.saveRoom(room); emit({ type: 'room', room }); emitState(); };

// ---- 작업 실행 ----
const workers = new Map<string, Worker>();
function worker(roomId: string): Worker {
  const found = workers.get(roomId);
  if (found) return found;
  const room = store.room(roomId);
  const project = store.project(room.projectId);
  if (!project) throw new Error('프로젝트 폴더가 연결된 대화방에서만 실행할 수 있어요');
  const w = new Worker({
    room, repo: project.path, worktrees: join(store.root, 'worktrees'), agents: active, notify, chrome: () => !!room.chrome,
    changed: () => update(room),
    say: (from, text, error) => { room.messages.push({ id: randomUUID(), from, text, at: Date.now(), error }); update(room); },
    ask: (agent, prompt, cwd, work, signal) =>
      askAgent(agent, { room, prompt, cwd, signal, work, tools: work, chrome: work, attachments: filesFrom(room.messages, meetingStart(room.messages)) }),
  });
  workers.set(roomId, w);
  return w;
}

/** 다음에 할 말을 추천하는 중인 방. 새 말을 보내면 그만둔다 */
const hints = new Map<string, AbortController>();
async function suggest(room: Room) {
  const last = room.messages.findLast((m) => m.from !== 'system');
  const info = known.find((i) => i.agent === last?.from);
  if (!store.suggest || !last || last.error || !info || !active().includes(info.agent)) return;
  const abort = new AbortController();
  hints.set(room.id, abort);
  try {
    const text = cleanSuggestion(await askAgent(info.agent, { room, prompt: suggestPrompt(room.messages), cwd: join(store.root, 'empty'), attachments: [], signal: abort.signal, tools: false, chrome: false, work: false, plain: true, setting: lightSetting(info, store.agents[info.agent]) }));
    if (text && !abort.signal.aborted) emit({ type: 'suggest', roomId: room.id, text });
  } catch { /* 추천은 없어도 된다 */ } finally { if (hints.get(room.id) === abort) hints.delete(room.id); }
}

function send(roomId: string, text: string, uploads: Upload[], mode: 'meeting' | 'chat') {
  const room = store.room(roomId);
  if (!text.trim() && !uploads.length) return;
  if (updating) throw new Error(`${AGENT_NAME[updating]}를 업데이트하는 중이에요. 끝나면 다시 보내 주세요`);
  hints.get(roomId)?.abort();
  const attachments = store.attach(roomId, uploads);
  if (!room.messages.length) room.title = (text.trim() || attachments[0]?.name || '새 대화').split('\n')[0].slice(0, 40);
  room.messages.push({ id: randomUUID(), from: 'user', text, at: Date.now(), attachments });
  const changed = () => update(room);
  changed();
  // 회의 중에 보낸 말은 다음 단계 프롬프트에 들어간다
  if (running.has(roomId)) return;

  const state: Running = { abort: new AbortController(), typing: [], phase: null };
  running.set(roomId, state);
  const project = store.project(room.projectId);
  const busy = (typing: AgentId[], phase: Phase) => {
    Object.assign(state, { typing, phase });
    emit({ type: 'busy', roomId, running: true, typing, phase });
  };
  void (async () => {
    try {
      if (project && !existsSync(project.path)) throw new Error(`프로젝트 폴더가 없어요: ${project.path}`);
      await infos;
      const agents = active();
      if (!agents.length) throw new Error('연결된 AI가 없어요. 설정에서 AI를 연결해 주세요');
      const ctx = {
        room, changed, busy, agents, to: chatTarget(store.chatWith, agents), tools: true, chrome: !!room.chrome, signal: state.abort.signal, hasProject: !!project,
        edit: !!project && mode === 'chat',
        ask: (agent: AgentId, i: { prompt: string; cwd: string; attachments: Attachment[]; plain?: boolean; edit?: boolean }) =>
          askAgent(agent, { room, prompt: i.prompt, cwd: i.cwd, attachments: i.attachments, signal: state.abort.signal, tools: !i.plain, chrome: !i.plain, work: false, plain: i.plain, edit: !i.plain && i.edit }),
        cwd: project?.path ?? join(store.root, 'empty'),
      };
      await (mode === 'meeting' ? meeting(ctx) : chat(ctx));
      if (mode === 'meeting') { store.saveMinutes(room); notify('회의가 끝났어요', room.title); }
    } catch (e) {
      const stopped = state.abort.signal.aborted;
      room.messages.push({ id: randomUUID(), from: 'system', at: Date.now(), text: stopped ? '회의를 멈췄어요' : (e as Error).message, error: !stopped });
      if (!stopped) notify('회의가 멈췄어요', (e as Error).message);
    } finally {
      running.delete(roomId);
      changed();
      emit({ type: 'busy', roomId, running: false, typing: [], phase: null });
      if (!state.abort.signal.aborted) void suggest(room);
    }
  })();
}

/** 업데이트 중인 AI. 그동안 새 회의와 작업을 막는다 */
let updating: AgentId | null = null;
const MODEL = /^[\w@~][\w.:/@~+-]{0,199}$/;
function handlers() {
  const on = (name: string, fn: (...args: any[]) => unknown) => ipcMain.handle(name, (_e, ...args) => fn(...args));
  on('state', () => store.state());
  on('project:add', async () => {
    const r = await dialog.showOpenDialog(win!, { title: '프로젝트 폴더 선택', properties: ['openDirectory'] });
    if (r.canceled) return null;
    const project = store.addProject(r.filePaths[0]);
    emitState();
    return project;
  });
  on('project:set', (id: string, p: { groupId?: string | null }) => { store.setProject(id, p); emitState(); });
  on('item:move', (id: string, target: string | null, after: boolean) => { store.moveItem(id, target, !!after); emitState(); });
  on('project:remove', (id: string) => {
    const rooms = store.roomsOf(id);
    if (rooms.some((r) => running.has(r.id) || workers.get(r.id)?.active)) throw new Error('회의나 작업을 먼저 멈춰 주세요');
    if (rooms.some((r) => r.tasks.some((t) => t.worktree))) throw new Error('아직 합치거나 버리지 않은 작업이 있어요');
    if (terminals.has(id)) throw new Error('이 프로젝트의 터미널을 먼저 닫아 주세요');
    store.hideProject(id);
    emitState();
  });
  on('group:add', (projectId?: string) => { const g = store.addGroup(projectId); emitState(); return g; });
  on('group:set', (id: string, p: { name?: string; collapsed?: boolean }) => { store.setGroup(id, p); emitState(); });
  on('group:remove', (id: string) => { store.removeGroup(id); emitState(); });
  on('room:create', (projectId: string | null) => { const room = store.createRoom(projectId); emitState(); return room; });
  on('room:open', (id: string) => {
    const r = running.get(id);
    return { room: store.room(id), running: !!r, typing: r?.typing ?? [], phase: r?.phase ?? null };
  });
  on('room:delete', (id: string) => {
    if (running.has(id) || workers.get(id)?.active) throw new Error('회의나 작업을 먼저 멈춰 주세요');
    if (store.room(id).tasks.some((t) => t.worktree)) throw new Error('아직 합치거나 버리지 않은 작업이 있어요');
    hints.get(id)?.abort();
    workers.delete(id);
    store.deleteRoom(id);
    emitState();
  });
  on('room:chrome', (id: string, on: boolean) => { const room = store.room(id); room.chrome = !!on; update(room); });
  on('term:open', (projectId: string | null, shell: 'pwsh' | 'bash') => {
    const p = store.project(projectId);
    if (p && !existsSync(p.path)) throw new Error(`프로젝트 폴더가 없어요: ${p.path}`);
    return terminals.open(p?.id ?? null, p?.path ?? app.getPath('home'), shell === 'bash' ? 'bash' : 'pwsh');
  });
  on('term:ready', (id: string) => terminals.ready(id));
  on('term:write', (id: string, data: string) => terminals.write(id, data));
  on('term:resize', (id: string, cols: number, rows: number) => terminals.resize(id, cols, rows));
  on('term:close', (id: string) => terminals.close(id));
  on('voice:status', () => voice.status());
  on('voice:download', () => voice.download());
  on('voice:warm', () => voice.warm());
  on('voice:transcribe', (sound: Float32Array) => voice.transcribe(sound));
  on('send', send);
  on('stop', (id: string) => running.get(id)?.abort.abort());
  on('requests', () => [...requests.values()].map((r) => r.request));
  on('answer', (id: string, a: Answer) => requests.get(id)?.done(a));

  on('agents', (again: boolean) => (again ? refreshInfo() : infos));
  on('agent:set', (agent: AgentId, s: AgentSetting) => {
    // CLI에는 실행 인자로 들어가서 글자를 좁힌다. API 모델 이름에는 / 와 : 도 쓴다
    const fits = BUILTIN.includes(agent) ? [s.model, s.effort].every((v) => /^[\w.-]*$/.test(v) && !v.startsWith('-')) : MODEL.test(s.model) && !s.effort;
    if (!AGENTS.includes(agent) || !fits) throw new Error('잘못된 설정이에요');
    store.agents[agent] = { enabled: !!s.enabled, model: s.model, effort: s.effort };
    store.saveSettings();
    emitState();
  });
  on('custom:models', (url: string, key: string) => listModels({ url: cleanUrl(url, key.trim()), key: key.trim() }));
  on('custom:add', async (a: { name: string; url: string; key: string; model: string }) => {
    const key = a.key.trim();
    const api = { url: cleanUrl(a.url, key), key };
    if (!MODEL.test(a.model)) throw new Error('모델 이름을 확인해 주세요');
    if (key && !safeStorage.isEncryptionAvailable()) throw new Error('이 컴퓨터에서는 키를 암호화해서 저장할 수 없어요');
    // 주소와 키, 모델이 맞는지 한마디 주고받아 확인한다
    await askApi(api, { prompt: '연결 확인이야. "네"라고만 답해.', cwd: join(store.root, 'empty'), attachments: [], plain: true, signal: AbortSignal.timeout(120_000), setting: { enabled: true, model: a.model, effort: '' } });
    const { id } = store.addAgent({ name: a.name, url: api.url, model: a.model, key: key && safeStorage.encryptString(key).toString('base64') });
    const info = await apiInfo(id);
    infos = infos.then((r) => (known = [...r.filter((i) => i.agent !== id), info]));
    await infos;
    emitState();
  });
  on('custom:remove', (id: AgentId) => {
    if (running.size || [...workers.values()].some((w) => w.active)) throw new Error('회의나 작업을 먼저 멈춰 주세요');
    store.removeAgent(id);
    // 같은 이름으로 다른 서버를 추가하면 id를 이어받으므로 "계속 허용"은 지운다
    for (const key of always) if (JSON.parse(key)[1] === id) always.delete(key);
    infos = infos.then((r) => (known = r.filter((i) => i.agent !== id)));
    emitState();
  });
  on('prefs', (p: Partial<Pick<AppState, 'chatWith' | 'approval' | 'theme' | 'panel' | 'nav' | 'suggest'>>) => {
    if (p.suggest !== undefined) store.suggest = !!p.suggest;
    if (p.panel !== undefined) store.panel = !!p.panel;
    if (p.nav !== undefined) store.nav = !!p.nav;
    if (p.chatWith && (p.chatWith === 'all' || AGENTS.includes(p.chatWith))) store.chatWith = p.chatWith;
    if (p.approval && APPROVALS.includes(p.approval)) store.approval = p.approval;
    if (p.theme && ['system', 'light', 'dark'].includes(p.theme)) nativeTheme.themeSource = store.theme = p.theme;
    store.saveSettings();
    emitState();
  });
  on('agent:login', (agent: AgentId) => { if (BUILTIN.includes(agent)) openLogin(agent, join(store.root, 'empty')); });

  on('updates', () => Promise.all(BUILTIN.map((a) => checkUpdate(a, join(store.root, 'empty')))));
  on('agent:update', async (agent: AgentId) => {
    if (!BUILTIN.includes(agent)) throw new Error('없는 AI예요');
    if (updating) throw new Error('다른 업데이트가 끝나면 다시 해 주세요');
    if (running.size || hints.size || [...workers.values()].some((w) => w.active)) throw new Error('회의나 작업이 끝난 뒤에 업데이트해 주세요');
    updating = agent;
    try { await infos; await runUpdate(agent, join(store.root, 'empty')); } finally { updating = null; }
    await refreshInfo();
  });

  on('ssh:add', async (s: SshServer) => {
    if (!s.name.trim() || store.servers.some((x) => x.name === s.name)) throw new Error('다른 이름을 적어 주세요');
    if (!Number.isInteger(s.port) || s.port < 1 || s.port > 65535) throw new Error('포트 번호를 확인해 주세요');
    if (s.keyPath && !existsSync(s.keyPath)) throw new Error('키 파일을 찾지 못했어요');
    const server = { id: randomUUID(), name: s.name.trim(), target: s.target.trim(), port: s.port, keyPath: s.keyPath };
    sshArgs(server, 'true');
    const r = await sshRun(server, 'echo ai-meeting-ok', true);
    if (!r.text.includes('ai-meeting-ok')) throw new Error(`접속하지 못했어요. 비밀번호 없이 키로 접속되는 서버여야 해요. (${r.text.trim().slice(-200)})`);
    store.servers.push(server);
    store.saveSettings();
    emitState();
  });
  on('ssh:key', async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'SSH 개인 키 선택', properties: ['openFile', 'showHiddenFiles'], defaultPath: join(app.getPath('home'), '.ssh') });
    return r.canceled ? null : r.filePaths[0];
  });
  on('ssh:remove', (id: string) => { store.servers = store.servers.filter((s) => s.id !== id); store.saveSettings(); emitState(); });

  on('task:edit', (roomId: string, id: string, p: Pick<Task, 'title' | 'detail' | 'assignee' | 'dependsOn'>) => {
    const room = store.room(roomId);
    const t = room.tasks.find((x) => x.id === id);
    if (t?.status !== 'todo') throw new Error('승인 전 작업만 고칠 수 있어요');
    Object.assign(t, { title: p.title, detail: p.detail, assignee: p.assignee, dependsOn: p.dependsOn.filter((d) => d !== id && room.tasks.some((x) => x.id === d)) });
    update(room);
  });
  on('task:remove', (roomId: string, id: string) => {
    const room = store.room(roomId);
    if (room.tasks.find((x) => x.id === id)?.status !== 'todo') throw new Error('승인 전 작업만 뺄 수 있어요');
    room.tasks = room.tasks.filter((x) => x.id !== id);
    for (const t of room.tasks) t.dependsOn = t.dependsOn.filter((d) => d !== id);
    update(room);
  });
  on('task:approve', async (roomId: string) => { if (updating) throw new Error('업데이트가 끝나면 다시 해 주세요'); await infos; await worker(roomId).approve(); });
  on('task:stop', (roomId: string, id: string) => worker(roomId).stop(id));
  on('task:handoff', (roomId: string, id: string, to: AgentId, note: string) => { if (updating) throw new Error('업데이트가 끝나면 다시 해 주세요'); return worker(roomId).handoff(id, to, note); });
  on('task:merge', (roomId: string, id: string) => worker(roomId).merge(id));
  on('task:discard', (roomId: string, id: string) => worker(roomId).discard(id));
  on('task:diff', (roomId: string, id: string) => {
    const t = worker(roomId).task(id);
    if (!t.worktree || !t.base) throw new Error('아직 바뀐 내용이 없어요');
    return git.diff(tree(t), t.base);
  });

  const repo = (projectId: string) => {
    const p = store.project(projectId);
    if (!p) throw new Error('프로젝트를 찾을 수 없어요');
    return p.path;
  };
  on('git:status', (p: string) => git.status(repo(p)));
  on('git:init', (p: string) => git.init(repo(p)));
  on('git:commit', (p: string, paths: string[], message: string) => git.commit(repo(p), paths, message));
  on('git:push', (p: string) => git.push(repo(p)));
  on('git:pull', (p: string) => git.pull(repo(p)));
  on('git:connect', (p: string, url: string) => git.connect(repo(p), url.trim()));
  on('git:create', (p: string, name: string, isPublic: boolean) => git.createGithub(repo(p), name.trim(), isPublic));

  on('limit', (agent: AgentId) => { if (BUILTIN.includes(agent) && agent !== updating) return readLimit(agent, join(store.root, 'empty')); });
  on('avatar', (who: AgentId | 'user', file: Upload | null) => { store.setAvatar(who, file); emitState(); });
  on('minutes', (id: string) => shell.showItemInFolder(store.saveMinutes(store.room(id))));
}

/** 제목줄은 화면이 그리고, 창 버튼만 윈도우가 같은 색으로 얹는다. 높이는 style.css의 --bar보다 줄 두께만큼 작다 */
const windowButtons = () => (nativeTheme.shouldUseDarkColors ? { color: '#1e2128', symbolColor: '#e8eaef', height: 35 } : { color: '#ffffff', symbolColor: '#1d2129', height: 35 });

function createWindow() {
  const area = testArea();
  win = new BrowserWindow({
    ...(area ? { x: area.x + 40, y: area.y + 40, show: false } : {}),
    width: 1280, height: 820, minWidth: 900, minHeight: 600, title: 'ATTO', backgroundColor: nativeTheme.shouldUseDarkColors ? '#15171c' : '#f4f5f7', autoHideMenuBar: true,
    titleBarStyle: 'hidden', titleBarOverlay: windowButtons(),
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true },
  });
  if (area) win.showInactive(); // 시험 창이 사용자가 치던 글자를 가로채지 않게 한다
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.on('closed', () => voice.close()); // 숨은 창이 남으면 앱이 꺼지지 않는다
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { win?.show(); win?.focus(); });
  void app.whenReady().then(() => {
    app.setAppUserModelId('kr.sunsangnim.ai-meeting');
    store = new Store(app.getPath('userData') + sep + 'data');
    nativeTheme.themeSource = store.theme;
    // 화면에는 첨부와 프사 폴더의 파일만 보여준다
    protocol.handle('media', (req) => {
      const path = resolve(decodeURIComponent(new URL(req.url).pathname.slice(1)));
      const ok = ['attachments', 'avatars'].some((d) => path.startsWith(join(store.root, d) + sep));
      return ok ? net.fetch(pathToFileURL(path).href) : new Response(null, { status: 403 });
    });
    browser = new Browser({ profile: join(store.root, 'chrome-profile'), args: () => { const a = testArea(); return a ? [`--window-position=${a.x + 200},${a.y + 120}`, '--window-size=1100,800'] : []; } });
    voice = new Voice(store.root, emit);
    // 우리 창의 마이크만 허용하고 카메라는 막는다
    session.defaultSession.setPermissionRequestHandler((wc, permission, done, details) =>
      done(permission === 'media' ? wc === win?.webContents && !!(details as any).mediaTypes?.every((t: string) => t === 'audio') : wc === win?.webContents));
    void refreshInfo();
    handlers();
    createWindow();
    nativeTheme.on('updated', () => { if (win && !win.isDestroyed()) win.setTitleBarOverlay(windowButtons()); });
  });
  app.on('window-all-closed', () => { for (const r of running.values()) r.abort.abort(); for (const h of hints.values()) h.abort(); for (const w of workers.values()) w.stopAll(); terminals.closeAll(); void browser.closeAll().finally(() => app.quit()); });
}
