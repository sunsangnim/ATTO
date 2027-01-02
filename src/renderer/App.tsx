import { ArrowUp, Check, CheckCheck, CircleHelp, FilePenLine, FileText, Folder, FolderPlus, FoldVertical, Gavel, Globe, Layers, Lightbulb, MessageCircle, Moon, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, Plus, RefreshCw, Server, Settings as Gear, Square, SquarePen, SquareTerminal, Sun, Swords, UserCog, Users, X, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import Markdown from 'react-markdown';
import remarkCjkFriendly from 'remark-cjk-friendly';
import remarkGfm from 'remark-gfm';
import { SUMMARIZE_AT, talkSize } from '../core/context';
import { AGENTS, AGENT_NAME, BUILTIN, registerAgents, chatTarget, type AgentId, type AgentLimit, type AgentUpdate, type AppState, type Attachment, type Message, type Phase, type Project, type Request, type Room, type Upload } from '../core/types';
import { Btn, Mark } from './Btn';
import { Avatar, mediaUrl } from './Avatar';
import { greeting } from './greeting';
import icon from '../../build/icon.png';
import { FolderPicker } from './FolderPicker';
import { Mic } from './Mic';
import { Badge, Nav, Rail } from './Nav';
import { Dot, Sessions } from './Sessions';
import { Picker } from './Picker';
import { AppSkeleton, LimitBars, LimitRows, visibly } from './Skeleton';
import { Side } from './Side';
import { Settings, useAgents, type Page } from './Settings';
import { Terminals } from './Terminal';

const PHASE: Record<Phase, string> = { summary: '지난 대화를 요약하는 중', chat: '대화', roles: '역할 정하는 중', opinion: '1. 의견', rebuttal: '2. 반박', conclusion: '3. 결론' };
const PHASE_ICON: Record<Phase, LucideIcon> = { summary: FoldVertical, chat: MessageCircle, roles: UserCog, opinion: Lightbulb, rebuttal: Swords, conclusion: Gavel };
const time = (at: number) => new Date(at).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
const nameOf = (m: Message) => (m.from === 'user' ? '나' : m.from === 'system' ? '' : AGENT_NAME[m.from]);
const errorText = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
type Mode = 'meeting' | 'chat';
type Avatars = AppState['avatars'];
interface Busy { running: boolean; typing: AgentId[]; phase: Phase | null }
const IDLE: Busy = { running: false, typing: [], phase: null };

export function App() {
  const [state, show] = useState<AppState | null>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const [busy, setBusy] = useState<Record<string, Busy>>({});
  const [zoom, setZoom] = useState<Attachment | null>(null);
  const [error, setError] = useState('');
  const [requests, setRequests] = useState<Request[]>([]);
  const [settings, setSettings] = useState<Page | null>(null);
  const [terminal, setTerminal] = useState(false);
  const { infos, checking, again, refresh, reload } = useAgents();
  const [updates, setUpdates] = useState<AgentUpdate[]>([]);
  const checkUpdates = useCallback(() => window.api.updates().then(setUpdates, () => {}), []);
  useEffect(() => { void checkUpdates(); const t = setInterval(checkUpdates, 6 * 60 * 60_000); return () => clearInterval(t); }, [checkUpdates]);
  const [hello, setHello] = useState(() => greeting());
  const [home, setHome] = useState<string | null>(null);
  const [hints, setHints] = useState<Record<string, string>>({});
  const [naming, setNaming] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('chat');
  const current = useRef<string | null>(null);

  const attempt = useCallback(async (fn: () => Promise<unknown>) => {
    try { setError(''); await fn(); return true; } catch (e) { setError(errorText(e)); return false; }
  }, []);

  useEffect(() => {
    const setState = (s: AppState) => { registerAgents(s.custom); show(s); };
    void window.api.state().then(setState);
    void window.api.requests().then(setRequests);
    return window.api.onEvent((e) => {
      if (e.type === 'state') setState(e.state);
      else if (e.type === 'room') { if (e.room.id === current.current) setRoom(e.room); }
      else if (e.type === 'requests') setRequests(e.requests);
      else if (e.type === 'suggest') setHints((h) => ({ ...h, [e.roomId]: e.text }));
      else if (e.type === 'busy') { setBusy((b) => ({ ...b, [e.roomId]: e })); if (e.running) setHints((h) => ({ ...h, [e.roomId]: '' })); }
    });
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setZoom(null); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  const open = (id: string, next: Mode = 'chat') => attempt(async () => {
    const moved = current.current !== id;
    current.current = id;
    const r = await window.api.openRoom(id);
    if (current.current !== id) return;
    setRoom(r.room);
    if (moved) setMode(next);
    setBusy((b) => ({ ...b, [id]: r }));
  });
  /** 첫 화면으로 간다. 대화방은 첫 메시지를 보낼 때 만든다 */
  const goHome = (projectId: string | null) => { if (current.current) setMode('chat'); current.current = null; setRoom(null); setHome(projectId); setError(''); setHello((last) => greeting(last)); };
  const start = (text: string, files: Upload[], mode: Mode) => attempt(async () => {
    const id = (await window.api.createRoom(home)).id;
    await open(id, mode);
    await window.api.send(id, text, files, mode);
  });
  const remove = (id: string) => attempt(async () => {
    await window.api.deleteRoom(id);
    if (current.current === id) { current.current = null; setRoom(null); setMode('chat'); }
  });

  if (!state) return <><TitleBar /><AppSkeleton /></>;
  const agents = AGENTS.filter((a) => state.agents[a]?.enabled && infos.find((i) => i.agent === a)?.loggedIn);
  const picker = (meeting: boolean) => <Picker state={state} infos={infos} agents={agents} checking={checking} again={again} meeting={meeting} refresh={refresh} onSettings={() => setSettings('ai')} attempt={attempt} />;
  const project = state.projects.find((p) => p.id === (room ? room.projectId : home));
  /** 왼쪽에서 고른 프로젝트. 대화를 보고 있으면 그 대화의 프로젝트다 */
  const here = room ? room.projectId : home;
  const status = (id: string) => ({ running: !!busy[id]?.running, waiting: requests.some((q) => q.roomId === id) });
  const now = (room && busy[room.id]) || IDLE;
  /** 제목 옆에 보일 AI. 회의는 모두, 대화는 답할 AI만 */
  const inMeeting = mode === 'meeting' || (now.running && !!now.phase && now.phase !== 'chat' && now.phase !== 'summary');
  const faces = inMeeting ? agents : chatTarget(state.chatWith, agents);
  const openProject = (id: string | null) => { const last = state.rooms.find((r) => r.projectId === id); if (last) void open(last.id); else goHome(id); };
  const { nav, panel } = state;
  return (
    <>
    <TitleBar
      left={!settings && <Btn icon={nav ? PanelLeftClose : PanelLeftOpen} size={17} aria-expanded={nav} label={nav ? '왼쪽 칸 접기' : '왼쪽 칸 펼치기'} onClick={() => attempt(() => window.api.setPrefs({ nav: !nav }))} />}
      right={!settings && <Btn icon={panel ? PanelRightClose : PanelRightOpen} size={17} aria-expanded={panel} label={panel ? '오른쪽 칸 접기' : '오른쪽 칸 펼치기'} onClick={() => attempt(() => window.api.setPrefs({ panel: !panel }))} />} />
    <div className="app">
      <aside className={state.nav ? 'side' : 'side shut'} aria-label="프로젝트와 설정">
        <div className="side-top">
          <Btn icon={SquarePen} label="새 대화" onClick={() => goHome(here)} />
          {state.nav && <><span className="grow" />
          <Btn icon={Layers} label="그룹 만들기" hint="프로젝트를 끌어다 넣어요" onClick={() => attempt(async () => setNaming((await window.api.addGroup()).id))} />
          <Btn icon={FolderPlus} label="프로젝트 추가" onClick={() => attempt(async () => { const p = await window.api.addProject(); if (p) goHome(p.id); })} /></>}
        </div>
        {!state.nav ? <Rail state={state} home={here} status={status} onOpen={openProject} /> : <Nav state={state} naming={naming} setNaming={setNaming} attempt={attempt} onNew={goHome} home={here}
          onOpen={openProject}
          alive={(r) => <Dot key={r.id} {...status(r.id)} />}
          onRemoved={(id) => { if (room?.projectId === id || (!room && home === id)) goHome(null); else if (home === id) setHome(null); }}
        />}
        <Limits agents={agents} expected={AGENTS.filter((a) => state.agents[a]?.enabled).length} checking={checking} avatars={state.avatars} updates={updates.filter((u) => u.available && state.agents[u.agent]?.enabled).length} onSettings={setSettings} onError={setError} />
      </aside>

      <main>
        {error && <div className="error" role="alert">{error}<Btn icon={X} size={15} label="오류 닫기" onClick={() => setError('')} /></div>}
        {!room ? (
          <>
          {project && <header className="room-head"><Crumb project={project} title="새 대화" /></header>}
          <div className="home">
            <div className="hello">
              <p className="brand"><img src={icon} alt="" />ATTO</p>
              <h1>{hello}</h1>
            </div>
            <Composer key="home" mode={mode} setMode={setMode} focusOn={home} running={false} picker={picker} onSend={start} onError={setError}
              project={<FolderPicker state={state} value={home} onChange={setHome} />} />
            <div className="recent">
              {state.rooms.slice(0, 4).map((r) => <button key={r.id} onClick={() => open(r.id)}>{r.projectId ? <Folder size={17} aria-hidden /> : <MessageCircle size={17} aria-hidden />}<span>{r.title}</span></button>)}
            </div>
          </div>
          </>
        ) : (
          <>
            <header className="room-head">
              <div className="stack">{faces.map((a) => <Avatar key={a} who={a} src={state.avatars[a]} size={30} />)}</div>
              <Crumb project={project} title={room.title} onProject={() => goHome(here)} />
              {now.running && now.phase && <Mark icon={PHASE_ICON[now.phase]} label={PHASE[now.phase]} className="phase" size={18} />}
              <Btn icon={Globe} aria-pressed={!!room.chrome} label={`크롬 ${room.chrome ? '켜짐' : '꺼짐'}`} hint="AI가 앱 전용 크롬으로 웹 화면을 봐요. 새 사이트는 매번 물어봐요" onClick={() => attempt(() => window.api.setChrome(room.id, !room.chrome))} />
              <Btn icon={SquareTerminal} aria-pressed={terminal} label="터미널" onClick={() => setTerminal(!terminal)} />
              {now.running
                ? <Btn icon={Square} className="danger" label="멈추기" onClick={() => window.api.stop(room.id)} />
                : room.messages.length > 0 && <Btn icon={FileText} label="회의록" onClick={() => attempt(() => window.api.showMinutes(room.id))} />}
            </header>
            <Talk key={room.id} room={room} busy={now} avatars={state.avatars} onZoom={setZoom} />
            {requests.filter((r) => r.roomId === room.id).map((r) => <RequestCard key={r.id} request={r} avatars={state.avatars} />)}
            <Composer key={`c${room.id}`} mode={mode} setMode={setMode} gauge={<Gauge room={room} />} hint={state.suggest ? hints[room.id] : ''} onHintClose={() => setHints((h) => ({ ...h, [room.id]: '' }))} running={now.running} picker={picker} onSend={(t, f, m) => attempt(() => window.api.send(room.id, t, f, m))} onError={setError} />
          </>
        )}
        <Terminals projectId={project?.id ?? null} visible={terminal && !!room} onClose={() => setTerminal(false)} attempt={attempt} />
      </main>

      <Side room={room} project={project} agents={agents} avatars={state.avatars} attempt={attempt} open={panel} onOpen={() => attempt(() => window.api.setPrefs({ panel: true }))}
        sessions={<Sessions key={here ?? 'none'} name={project?.name ?? '대화'} rooms={state.rooms.filter((r) => r.projectId === here)} active={room?.id} status={status} onOpen={open} onNew={() => goHome(here)} onDelete={remove} />} />
      {settings && <Settings first={settings} state={state} infos={infos} updates={updates} checking={checking} again={again} refresh={async () => { await Promise.all([refresh(), checkUpdates()]); }} reload={reload} onClose={() => setSettings(null)} />}
      {zoom && <div className="zoom" role="dialog" aria-label={zoom.name} onClick={() => setZoom(null)}><img src={mediaUrl(zoom.path)} alt={zoom.name} /></div>}
    </div>
    </>
  );
}

/** 창 제목줄. 빈 곳을 끌면 창이 움직이고, 오른쪽 끝의 창 버튼은 윈도우가 그린다 */
const TitleBar = ({ left, right }: { left?: ReactNode; right?: ReactNode }) => <header className="titlebar"><img src={icon} alt="" /><span>ATTO</span>{left}<span className="grow" />{right}</header>;

/** 프로젝트 / 대화 제목. 프로젝트를 누르면 그 프로젝트에서 새로 쓴다 */
function Crumb({ project, title, onProject }: { project?: Project; title: string; onProject?: () => void }) {
  const name = <><Badge name={project?.name} /><span>{project?.name ?? '대화'}</span></>;
  return (
    <div className="crumb grow" role="group" aria-label="경로" title={project?.path}>
      {onProject ? <button type="button" aria-label={`${project?.name ?? '대화'} 첫 화면으로`} onClick={onProject}>{name}</button> : <span className="at">{name}</span>}<i aria-hidden>/</i><strong>{title}</strong>
    </div>
  );
}

function Talk({ room, busy, avatars, onZoom }: { room: Room; busy: Busy; avatars: Avatars; onZoom: (a: Attachment) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const lastTop = useRef(0);
  const content = useRef<HTMLDivElement>(null);
  // 메시지, 이미지, 창 크기 때문에 높이가 바뀌면 맨 아래를 유지한다
  useEffect(() => {
    const down = () => { if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight; };
    const watch = new ResizeObserver(down);
    watch.observe(box.current!);
    watch.observe(content.current!);
    return () => watch.disconnect();
  }, []);
  // 사용자가 위로 올렸을 때만 따라가기를 멈춘다
  const onScroll = () => {
    const b = box.current!;
    if (b.scrollHeight - b.scrollTop - b.clientHeight < 80) stick.current = true;
    else if (b.scrollTop < lastTop.current) stick.current = false;
    lastTop.current = b.scrollTop;
  };
  return (
    <div className="talk" ref={box} onScroll={onScroll}><div ref={content}>
      {room.messages.map((m, i) => {
        const newPhase = m.phase && ['opinion', 'rebuttal', 'conclusion'].includes(m.phase) && room.messages[i - 1]?.phase !== m.phase;
        return (
          <div key={m.id}>
            {newPhase && <div className="divider"><Mark icon={PHASE_ICON[m.phase!]} label={PHASE[m.phase!]} size={17} /></div>}
            {m.from === 'system' ? <div className={`notice ${m.error ? 'bad' : ''}`}>{m.text}</div> : (
              <div className={`msg ${m.from === 'user' ? 'mine' : ''}`}>
                {m.from !== 'user' && <Avatar who={m.from} src={avatars[m.from]} />}
                <div className="body">
                  <div className="who">{nameOf(m)}{m.role && <span>{m.role}</span>}</div>
                  <div className="line">
                    <div className={`bubble ${m.error ? 'bad' : ''}`}>
                      {m.attachments?.map((a) => a.image
                        ? <button key={a.id} className="thumb" onClick={() => onZoom(a)}><img src={mediaUrl(a.path)} alt={a.name} /></button>
                        : <div key={a.id} className="file"><FileText size={15} aria-hidden />{a.name}</div>)}
                      {m.error ? <><X size={14} aria-label="답하지 못함" /> {m.text}</> : m.from === 'user' ? m.text
                        : <Markdown remarkPlugins={[remarkGfm, remarkCjkFriendly]} components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a> }}>{m.text}</Markdown>}
                    </div>
                    <time>{time(m.at)}</time>
                  </div>
                </div>
                {m.from === 'user' && <Avatar who="user" src={avatars.user} />}
              </div>
            )}
            {m.id === room.summary?.upTo && <details className="summary"><summary title="여기까지는 AI에게 요약해서 넘겨요. 누르면 요약을 볼 수 있어요"><FoldVertical size={16} aria-hidden /><span>요약</span></summary><Markdown remarkPlugins={[remarkGfm, remarkCjkFriendly]} components={{ a: ({ children }) => <>{children}</> }}>{room.summary.text}</Markdown></details>}
          </div>
        );
      })}
      {busy.running && busy.typing.map((a) => (
        <div key={a} className="msg">
          <Avatar who={a} src={avatars[a]} />
          <div className="body"><div className="who">{AGENT_NAME[a]}</div><div className="bubble typing" aria-label="입력 중"><i /><i /><i /></div></div>
        </div>
      ))}
    </div></div>
  );
}

/** AI에게 넘기는 대화가 얼마나 찼는지 */
function Gauge({ room }: { room: Room }) {
  if (!room.messages.length) return null;
  const used = Math.min(100, Math.round((talkSize(room) / SUMMARIZE_AT) * 100));
  const label = `대화 ${used}% 참`;
  return <span className="gauge" role="img" aria-label={label} title={`${label} · 다 차면 다음 메시지 때 앞 대화를 요약해요`}><svg viewBox="0 0 20 20" width={20} height={20} aria-hidden><circle cx="10" cy="10" r="7.5" /><circle className="on" cx="10" cy="10" r="7.5" pathLength={100} strokeDasharray={`${used} 100`} /></svg></span>;
}

function Composer({ mode, setMode, focusOn, gauge, hint: hinted, onHintClose, running, picker: aiPicker, project, onSend, onError }: { mode: Mode; setMode: (m: Mode) => void; /** 바뀌면 입력창에 커서를 둔다 */ focusOn?: string | null; gauge?: React.ReactNode; /** 추천하는 다음 말 */ hint?: string; onHintClose?: () => void; running: boolean; picker: (meeting: boolean) => React.ReactNode; project?: React.ReactNode; onSend: (text: string, files: Upload[], mode: Mode) => Promise<boolean>; onError: (e: string) => void }) {
  const [text, setText] = useState('');
  const [files, setFiles] = useState<{ file: File; url: string | null }[]>([]);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { input.current?.focus(); }, [focusOn]);

  const add = (list: Iterable<File>) => {
    const all = [...list];
    const big = all.find((f) => f.size > 25 * 1024 * 1024);
    if (big) onError(`${big.name}: 25MB까지만 첨부할 수 있어요`);
    setFiles((f) => [...f, ...all.filter((x) => x !== big && x.size <= 25 * 1024 * 1024).map((file) => ({ file, url: file.type.startsWith('image/') ? URL.createObjectURL(file) : null }))]);
  };
  /** 받아쓴 글을 커서 자리에 넣는다 */
  const insert = (said: string) => {
    const t = input.current;
    if (!t) return;
    const [a, b] = [t.selectionStart, t.selectionEnd];
    const before = t.value.slice(0, a);
    const add = `${before && !/\s$/.test(before) ? ' ' : ''}${said}`;
    setText(before + add + t.value.slice(b));
    requestAnimationFrame(() => { t.focus(); t.setSelectionRange(a + add.length, a + add.length); });
  };
  const hint = !text && !running ? hinted : '';
  const takeHint = () => { setText(hint!); input.current?.focus(); };
  const send = async () => {
    if (!text.trim() && !files.length) return;
    const uploads = await Promise.all(files.map(async ({ file }) => ({ name: file.name, data: await file.arrayBuffer() })));
    if (!(await onSend(text, uploads, mode))) return;
    for (const f of files) if (f.url) URL.revokeObjectURL(f.url);
    setText('');
    setFiles([]);
  };
  return (
    <div className={`composer ${over ? 'over' : ''}`} onDragOver={() => setOver(true)} onDragLeave={() => setOver(false)} onDrop={(e) => { setOver(false); add(e.dataTransfer.files); }}>
      {files.length > 0 && (
        <div className="pending">
          {files.map((f, i) => (
            <div key={i}>{f.url ? <img src={f.url} alt={f.file.name} /> : <span className="file"><FileText size={15} aria-hidden />{f.file.name}</span>}
              <Btn icon={X} size={13} label={`${f.file.name} 빼기`} onClick={() => setFiles((x) => x.filter((_, j) => j !== i))} /></div>
          ))}
        </div>
      )}
      <div className="pill">
        <div className="write">
        <textarea ref={input} autoFocus value={text} rows={1} aria-label="메시지" aria-description={hint ? `추천: ${hint}. Tab을 누르면 채워요` : undefined} placeholder={hint ? '' : running ? '끼어들기' : mode === 'meeting' ? '안건을 적어 주세요' : '무엇이든 물어보세요'}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); add(e.clipboardData.files); } }}
          onKeyDown={(e) => {
            if (hint && e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); takeHint(); }
            if (hint && e.key === 'Escape') onHintClose?.();
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
          }} />
          {hint && <div className="ghost"><span title={hint}>{hint}</span><button type="button" tabIndex={-1} title="추천한 말 채우기 · Esc로 닫기" onClick={takeHint}>Tab</button></div>}
        </div>
        <div className="tools">
          <Btn icon={Plus} size={21} label="파일 첨부" onClick={() => picker.current?.click()} />
          <input ref={picker} type="file" multiple hidden onChange={(e) => { add(e.target.files ?? []); e.target.value = ''; }} />
          {!running && (
            <div className="modes" role="group" aria-label="방식">
              <Btn icon={MessageCircle} aria-pressed={mode === 'chat'} label="대화" hint="한 번씩만 답해요" onClick={() => setMode('chat')} />
              <Btn icon={Users} aria-pressed={mode === 'meeting'} label="회의" hint="의견, 반박, 결론" onClick={() => setMode('meeting')} />
            </div>
          )}
          {project}
          <span className="grow" />
          {aiPicker(mode === 'meeting')}
          {gauge}
          <Mic onText={insert} onError={onError} />
          <Btn icon={ArrowUp} size={20} className="send" disabled={!text.trim() && !files.length} label={running ? '끼어들기' : mode === 'meeting' ? '회의 시작' : '보내기'} onClick={send} />
        </div>
      </div>
    </div>
  );
}

function RequestCard({ request: r, avatars }: { request: Request; avatars: Avatars }) {
  const [text, setText] = useState('');
  const reply = (allow: boolean, always = false) => window.api.answer(r.id, { allow, always, text: text.trim() || undefined });
  const question = r.kind === 'question';
  return (
    <div className="request" role="group" aria-label={question ? '질문' : '승인 요청'}>
      <header><Avatar who={r.agent} src={avatars[r.agent]} size={28} /><strong>{AGENT_NAME[r.agent]}</strong><Mark size={18} icon={question ? CircleHelp : r.kind === 'ssh' ? Server : r.kind === 'site' ? Globe : r.kind === 'edit' ? FilePenLine : SquareTerminal} label={question ? '질문' : r.kind === 'ssh' ? '서버에서 명령 실행' : r.kind === 'site' ? '크롬으로 이 사이트 열기' : r.kind === 'edit' ? '프로젝트 파일 고치기' : 'PC에서 명령 실행'} /></header>
      {question ? <p>{r.text}</p> : <><pre>{r.text}</pre><small>{r.where}</small>{r.note && <small className="note">{r.note}</small>}</>}
      <div className="bar">
        <input value={text} aria-label={question ? '답' : '거부 이유'} placeholder={question ? '답' : '거부 이유'} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (question && e.key === 'Enter' && !e.nativeEvent.isComposing && text.trim()) void reply(true); }} />
        {question ? <Btn icon={ArrowUp} className="primary" label="답하기" disabled={!text.trim()} onClick={() => reply(true)} /> : <>
          <Btn icon={X} className="danger" label="거부" onClick={() => reply(false)} />
          {r.kind !== 'edit' && <Btn icon={CheckCheck} label={`${r.kind === 'site' ? '이 사이트' : '같은 명령'} 계속 허용`} hint="앱을 끌 때까지, 이 방에서 이 AI만" onClick={() => reply(true, true)} />}
          <Btn icon={Check} className="primary" label="허용" onClick={() => reply(true)} />
        </>}
      </div>
    </div>
  );
}

const DARK = window.matchMedia('(prefers-color-scheme: dark)');
/** 지금 화면이 어두운지. 고르지 않았으면 윈도우 설정을 따른다 */
function useDark() {
  return useSyncExternalStore((fn) => { DARK.addEventListener('change', fn); return () => DARK.removeEventListener('change', fn); }, () => DARK.matches);
}

const short = (label: string) => label.replace('시간', 'h').replace('주간', '7d');

function Limits({ agents, expected, checking, avatars, updates, onSettings, onError }: { agents: AgentId[]; expected: number; checking: boolean; avatars: Avatars; updates: number; onSettings: (page: Page) => void; onError: (e: string) => void }) {
  const dark = useDark();
  const [limits, setLimits] = useState<Partial<Record<AgentId, AgentLimit>>>({});
  const list = agents.join();
  /** 버튼을 눌러 다시 읽는 중인 AI. 5분마다 하는 확인은 조용히 한다 */
  const [waiting, setWaiting] = useState<AgentId[]>([]);
  const [at, setAt] = useState(0);
  const refresh = useCallback(async (byUser = false) => {
    const all = list.split(',').filter((x) => BUILTIN.includes(x));
    if (byUser) setWaiting(all);
    await Promise.all(all.map(async (a) => {
      try { const work = window.api.limit(a), l = await (byUser ? visibly(work) : work); setLimits((x) => ({ ...x, [a]: l })); } catch { /* 다음 확인 때 다시 읽는다 */ }
      if (byUser) setWaiting((w) => w.filter((x) => x !== a));
    }));
    if (all.length) setAt(Date.now());
  }, [list]);
  useEffect(() => { void refresh(); const t = setInterval(refresh, 5 * 60_000); return () => clearInterval(t); }, [refresh]);
  return (
    <div className="limits">
      {!agents.length && (checking ? <LimitRows count={expected} /> : <small><Mark icon={UserCog} label="연결된 AI가 없어요. 설정에서 연결해 주세요" /></small>)}
      {agents.map((a) => (
        <div key={a} className={`limit ${waiting.includes(a) ? 'wait' : ''}`} title={[AGENT_NAME[a], ...(limits[a]?.windows ?? []).map((w) => `${w.label} ${w.remaining}% 남음`)].join('\n')}>
          <Avatar who={a} src={avatars[a]} size={30} />
          <div className="grow">
            <strong className="sr">{AGENT_NAME[a]}</strong>
            {!BUILTIN.includes(a) ? <small>{AGENT_NAME[a]}</small> : !limits[a] || waiting.includes(a) ? <LimitBars labels={limits[a]?.windows.map((w) => short(w.label))} /> : limits[a].error ? <small title={limits[a].error}>?</small> : limits[a].windows.map((w) => (
              <div key={w.label} className="meter" title={`${AGENT_NAME[a]} ${w.label} 한도 ${w.remaining}% 남음 · ${w.resets}에 초기화`}>
                <span>{short(w.label)}</span><div><i className={w.remaining < 20 ? 'low' : ''} style={{ width: `${w.remaining}%` }} /></div><b>{w.remaining}%</b>
              </div>
            ))}
          </div>
        </div>
      ))}
      <div className="foot"><Btn icon={Gear} className={updates ? 'news' : ''} label="설정" hint={updates ? `업데이트할 AI ${updates}개` : 'AI 연결, 모델, 서버'} onClick={() => onSettings(updates ? 'ai' : 'general')} /><Btn icon={dark ? Sun : Moon} label={dark ? '밝은 화면으로' : '어두운 화면으로'} onClick={() => window.api.setPrefs({ theme: dark ? 'light' : 'dark' }).catch((e) => onError(errorText(e)))} /><span className="grow" /><Btn icon={RefreshCw} size={16} className={waiting.length ? 'spin' : ''} disabled={!!waiting.length || !agents.length} label={waiting.length ? '한도 확인 중' : '한도 새로고침'} hint={at ? `${time(at)}에 확인했어요` : undefined} onClick={() => refresh(true)} /></div>
    </div>
  );
}
