import { useCallback, useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkCjkFriendly from 'remark-cjk-friendly';
import remarkGfm from 'remark-gfm';
import { AGENTS, AGENT_NAME, type AgentId, type AgentLimit, type AppState, type Attachment, type Message, type Phase, type Request, type Room, type RoomSummary, type Upload } from '../core/types';
import { Avatar, mediaUrl } from './Avatar';
import { Side } from './Side';
import { Settings, useAgents } from './Settings';

const PHASE: Record<Phase, string> = { chat: '대화', roles: '역할 정하는 중', opinion: '1. 의견', rebuttal: '2. 반박', conclusion: '3. 결론' };
const time = (at: number) => new Date(at).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
const nameOf = (m: Message) => (m.from === 'user' ? '나' : m.from === 'system' ? '' : AGENT_NAME[m.from]);
const errorText = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
type Avatars = AppState['avatars'];
interface Busy { running: boolean; typing: AgentId[]; phase: Phase | null }
const IDLE: Busy = { running: false, typing: [], phase: null };

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const [busy, setBusy] = useState<Record<string, Busy>>({});
  const [zoom, setZoom] = useState<Attachment | null>(null);
  const [error, setError] = useState('');
  const [requests, setRequests] = useState<Request[]>([]);
  const [settings, setSettings] = useState(false);
  const { infos, checking, refresh } = useAgents();
  const current = useRef<string | null>(null);

  const attempt = useCallback(async (fn: () => Promise<unknown>) => {
    try { setError(''); await fn(); return true; } catch (e) { setError(errorText(e)); return false; }
  }, []);

  useEffect(() => {
    void window.api.state().then(setState);
    void window.api.requests().then(setRequests);
    return window.api.onEvent((e) => {
      if (e.type === 'state') setState(e.state);
      else if (e.type === 'room') { if (e.room.id === current.current) setRoom(e.room); }
      else if (e.type === 'requests') setRequests(e.requests);
      else setBusy((b) => ({ ...b, [e.roomId]: e }));
    });
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setZoom(null); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  const open = (id: string) => attempt(async () => {
    current.current = id;
    const r = await window.api.openRoom(id);
    if (current.current !== id) return;
    setRoom(r.room);
    setBusy((b) => ({ ...b, [id]: r }));
  });
  const create = (projectId: string | null) => attempt(async () => { await open((await window.api.createRoom(projectId)).id); });
  const remove = (id: string) => attempt(async () => {
    await window.api.deleteRoom(id);
    if (current.current === id) { current.current = null; setRoom(null); }
  });

  if (!state) return null;
  const agents = AGENTS.filter((a) => state.agents[a].enabled && infos.find((i) => i.agent === a)?.loggedIn);
  const project = state.projects.find((p) => p.id === room?.projectId);
  const now = (room && busy[room.id]) || IDLE;
  return (
    <div className="app">
      <aside className="side">
        <div className="side-top">
          <h1>AI 회의</h1>
          <button onClick={() => attempt(async () => { const p = await window.api.addProject(); if (p) await create(p.id); })}>+ 프로젝트</button>
        </div>
        <nav>
          {[...state.projects, { id: null, name: '폴더 없는 대화', path: '' }].map((p) => (
            <section key={p.id ?? 'none'}>
              <header title={p.path}><span>{p.name}</span><button aria-label={`${p.name}에 새 대화`} onClick={() => create(p.id)}>+</button></header>
              {state.rooms.filter((r) => r.projectId === p.id).map((r) => (
                <RoomItem key={r.id} room={r} active={r.id === room?.id} running={!!busy[r.id]?.running} waiting={requests.some((q) => q.roomId === r.id)} onOpen={() => open(r.id)} onDelete={() => remove(r.id)} />
              ))}
            </section>
          ))}
        </nav>
        <Limits agents={agents} checking={checking} avatars={state.avatars} onSettings={() => setSettings(true)} />
      </aside>

      <main>
        {error && <div className="error" role="alert">{error}<button onClick={() => setError('')} aria-label="닫기">×</button></div>}
        {!room ? (
          <div className="empty">
            <div className="stack">{agents.map((a) => <Avatar key={a} who={a} src={state.avatars[a]} size={56} />)}</div>
            <h2>무엇을 회의할까요?</h2>
            <p>프로젝트 폴더를 고르거나 바로 대화를 시작하세요.</p>
            <button className="primary" onClick={() => create(null)}>새 대화</button>
          </div>
        ) : (
          <>
            <header className="room-head">
              <div className="stack">{agents.map((a) => <Avatar key={a} who={a} src={state.avatars[a]} size={30} />)}</div>
              <div className="grow"><strong>{room.title}</strong><small>{project ? project.path : '폴더 없음'}</small></div>
              {now.running && now.phase && <span className="phase">{PHASE[now.phase]}</span>}
              {now.running
                ? <button className="danger" onClick={() => window.api.stop(room.id)}>멈추기</button>
                : room.messages.length > 0 && <button onClick={() => attempt(() => window.api.showMinutes(room.id))}>회의록</button>}
            </header>
            <Talk key={room.id} room={room} busy={now} avatars={state.avatars} onZoom={setZoom} />
            {requests.filter((r) => r.roomId === room.id).map((r) => <RequestCard key={r.id} request={r} avatars={state.avatars} />)}
            <Composer key={`c${room.id}`} running={now.running} onSend={(t, f, m, tools) => attempt(() => window.api.send(room.id, t, f, m, tools))} onError={setError} />
          </>
        )}
      </main>

      {room && (room.tasks.length > 0 || project) && <Side key={`s${room.id}`} room={room} project={project} agents={agents} avatars={state.avatars} attempt={attempt} />}
      {settings && <Settings state={state} infos={infos} checking={checking} refresh={refresh} onClose={() => setSettings(false)} />}
      {zoom && <div className="zoom" role="dialog" aria-label={zoom.name} onClick={() => setZoom(null)}><img src={mediaUrl(zoom.path)} alt={zoom.name} /></div>}
    </div>
  );
}

function RoomItem({ room, active, running, waiting, onOpen, onDelete }: { room: RoomSummary; active: boolean; running: boolean; waiting: boolean; onOpen: () => void; onDelete: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <div className={`room ${active ? 'active' : ''}`} onMouseLeave={() => setSure(false)}>
      <button className="room-open" onClick={onOpen}>{(running || waiting) && <i className={waiting ? 'dot ask' : 'dot'} title={waiting ? '답을 기다려요' : '회의 중'} />}{room.title}</button>
      {!running && <button className="room-del" aria-label="대화 삭제" onClick={() => (sure ? onDelete() : setSure(true))}>{sure ? '삭제?' : '×'}</button>}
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
            {newPhase && <div className="divider">{PHASE[m.phase!]}</div>}
            {m.from === 'system' ? <div className={`notice ${m.error ? 'bad' : ''}`}>{m.text}</div> : (
              <div className={`msg ${m.from === 'user' ? 'mine' : ''}`}>
                {m.from !== 'user' && <Avatar who={m.from} src={avatars[m.from]} />}
                <div className="body">
                  <div className="who">{nameOf(m)}{m.role && <span>{m.role}</span>}</div>
                  <div className="line">
                    <div className={`bubble ${m.error ? 'bad' : ''}`}>
                      {m.attachments?.map((a) => a.image
                        ? <button key={a.id} className="thumb" onClick={() => onZoom(a)}><img src={mediaUrl(a.path)} alt={a.name} /></button>
                        : <div key={a.id} className="file">📄 {a.name}</div>)}
                      {m.error ? `답하지 못했어요: ${m.text}` : m.from === 'user' ? m.text
                        : <Markdown remarkPlugins={[remarkGfm, remarkCjkFriendly]} components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a> }}>{m.text}</Markdown>}
                    </div>
                    <time>{time(m.at)}</time>
                  </div>
                </div>
                {m.from === 'user' && <Avatar who="user" src={avatars.user} />}
              </div>
            )}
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

function Composer({ running, onSend, onError }: { running: boolean; onSend: (text: string, files: Upload[], mode: 'meeting' | 'chat', tools: boolean) => Promise<boolean>; onError: (e: string) => void }) {
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'meeting' | 'chat'>('meeting');
  const [files, setFiles] = useState<{ file: File; url: string | null }[]>([]);
  const [over, setOver] = useState(false);
  const [tools, setTools] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const add = (list: Iterable<File>) => {
    const all = [...list];
    const big = all.find((f) => f.size > 25 * 1024 * 1024);
    if (big) onError(`${big.name}: 25MB까지만 첨부할 수 있어요`);
    setFiles((f) => [...f, ...all.filter((x) => x !== big && x.size <= 25 * 1024 * 1024).map((file) => ({ file, url: file.type.startsWith('image/') ? URL.createObjectURL(file) : null }))]);
  };
  const send = async () => {
    if (!text.trim() && !files.length) return;
    const uploads = await Promise.all(files.map(async ({ file }) => ({ name: file.name, data: await file.arrayBuffer() })));
    if (!(await onSend(text, uploads, mode, tools))) return;
    for (const f of files) if (f.url) URL.revokeObjectURL(f.url);
    setText('');
    setFiles([]);
  };
  return (
    <div className={`composer ${over ? 'over' : ''}`} onDragOver={() => setOver(true)} onDragLeave={() => setOver(false)} onDrop={(e) => { setOver(false); add(e.dataTransfer.files); }}>
      {files.length > 0 && (
        <div className="pending">
          {files.map((f, i) => (
            <div key={i}>{f.url ? <img src={f.url} alt={f.file.name} /> : <span>📄 {f.file.name}</span>}
              <button aria-label={`${f.file.name} 빼기`} onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}>×</button></div>
          ))}
        </div>
      )}
      <textarea autoFocus value={text} rows={3} placeholder={running ? '회의 중에 끼어들기 (다음 단계부터 반영돼요)' : mode === 'meeting' ? '회의 안건을 적어 주세요' : '메시지 (@클로드처럼 한 명만 부를 수 있어요)'}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); add(e.clipboardData.files); } }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
      <div className="bar">
        <button onClick={() => picker.current?.click()}>파일 첨부</button>
        <input ref={picker} type="file" multiple hidden onChange={(e) => { add(e.target.files ?? []); e.target.value = ''; }} />
        {!running && <div className="modes" role="group" aria-label="방식">
          <button aria-pressed={mode === 'meeting'} onClick={() => setMode('meeting')}>회의</button>
          <button aria-pressed={mode === 'chat'} onClick={() => setMode('chat')}>대화</button>
        </div>}
        {!running && <label className="check" title="AI가 PC 명령이나 SSH를 쓰려 하면 매번 물어봐요"><input type="checkbox" checked={tools} onChange={(e) => setTools(e.target.checked)} />명령·SSH 쓰기</label>}
        <span className="grow" />
        <button className="primary" disabled={!text.trim() && !files.length} onClick={send}>{running ? '끼어들기' : mode === 'meeting' ? '회의 시작' : '보내기'}</button>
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
      <header><Avatar who={r.agent} src={avatars[r.agent]} size={28} /><strong>{AGENT_NAME[r.agent]}{question ? '의 질문' : r.kind === 'ssh' ? ' · 서버에서 명령 실행' : ' · PC에서 명령 실행'}</strong></header>
      {question ? <p>{r.text}</p> : <><pre>{r.text}</pre><small>{r.where}</small></>}
      <div className="bar">
        <input value={text} placeholder={question ? '답을 적어 주세요' : '거부할 때 이유 (선택)'} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (question && e.key === 'Enter' && !e.nativeEvent.isComposing && text.trim()) void reply(true); }} />
        {question ? <button className="primary" disabled={!text.trim()} onClick={() => reply(true)}>답하기</button> : <>
          <button className="danger" onClick={() => reply(false)}>거부</button>
          <button title="앱을 끌 때까지, 이 방에서 이 AI의 똑같은 명령만" onClick={() => reply(true, true)}>같은 명령 계속 허용</button>
          <button className="primary" onClick={() => reply(true)}>허용</button>
        </>}
      </div>
    </div>
  );
}

function Limits({ agents, checking, avatars, onSettings }: { agents: AgentId[]; checking: boolean; avatars: Avatars; onSettings: () => void }) {
  const [limits, setLimits] = useState<Partial<Record<AgentId, AgentLimit>>>({});
  const list = agents.join();
  const refresh = useCallback(() => { for (const a of list ? (list.split(',') as AgentId[]) : []) void window.api.limit(a).then((l) => setLimits((x) => ({ ...x, [a]: l }))); }, [list]);
  useEffect(() => { refresh(); const t = setInterval(refresh, 5 * 60_000); return () => clearInterval(t); }, [refresh]);
  return (
    <div className="limits">
      <header><span>남은 한도</span><button onClick={refresh}>새로고침</button></header>
      {!agents.length && <small>{checking ? '연결된 AI를 확인하고 있어요…' : '연결된 AI가 없어요. 설정에서 연결해 주세요.'}</small>}
      {agents.map((a) => (
        <div key={a} className="limit">
          <Avatar who={a} src={avatars[a]} size={30} />
          <div className="grow">
            <strong>{AGENT_NAME[a]}</strong>
            {!limits[a] ? <small>확인 중…</small> : limits[a].error ? <small>{limits[a].error}</small> : limits[a].windows.map((w) => (
              <div key={w.label} className="meter" title={`${w.resets}에 초기화`}>
                <span>{w.label}</span><div><i className={w.remaining < 20 ? 'low' : ''} style={{ width: `${w.remaining}%` }} /></div><b>{w.remaining}%</b>
              </div>
            ))}
          </div>
        </div>
      ))}
      <button className="wide" onClick={onSettings}>설정 (AI 연결, 모델, 서버)</button>
    </div>
  );
}
