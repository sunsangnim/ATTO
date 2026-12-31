import { MessagesSquare, PanelRightClose, PanelRightOpen, ArrowDownToLine, ArrowRightLeft, ArrowUpFromLine, Ban, Check, CircleCheck, CircleDashed, CirclePause, Clock, Eye, GitBranch, GitCompare, GitMerge, Globe, Link, ListChecks, LoaderCircle, Lock, Pencil, Play, Plus, RefreshCw, ShieldAlert, Square, Trash2, TriangleAlert, X, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AGENT_NAME, type AgentId, type AppState, type GitStatus, type Project, type Room, type Task, type TaskStatus } from '../core/types';
import { Avatar } from './Avatar';
import { Btn, Mark } from './Btn';
import { GitRows } from './Skeleton';

type Attempt = (fn: () => Promise<unknown>) => Promise<boolean>;
interface Props { room: Room; project?: Project; agents: AgentId[]; avatars: AppState['avatars']; attempt: Attempt }
const STATUS: Record<TaskStatus, string> = { todo: '승인 전', waiting: '순서 기다림', running: '작업 중', review: '검토 중', ready: '합치기 대기', failed: '멈춤', merged: '합침', discarded: '버림' };

const STATUS_ICON: Record<TaskStatus, LucideIcon> = { todo: CircleDashed, waiting: Clock, running: LoaderCircle, review: Eye, ready: CircleCheck, failed: CirclePause, merged: GitMerge, discarded: Ban };

/** 오른쪽 칸. 대화 목록은 늘 있고, 분담표와 Git은 볼 것이 있을 때만 나온다. 접으면 아이콘만 남는다 */
export function Side({ room, sessions, open, onToggle, ...p }: Omit<Props, 'room'> & { room: Room | null; sessions: ReactNode; open: boolean; onToggle: (open: boolean) => void }) {
  const [picked, setTab] = useState<'rooms' | 'tasks' | 'git'>('rooms');
  const [diff, setDiff] = useState<{ title: string; text: string } | null>(null);
  const todo = room?.tasks.filter((t) => t.status === 'todo').length ?? 0;
  // 보고 있던 회의가 끝나 승인할 작업이 생기면 분담표를 보여준다
  const before = useRef({ id: room?.id, todo });
  useEffect(() => {
    if (before.current.id === room?.id && todo > before.current.todo) setTab('tasks');
    before.current = { id: room?.id, todo };
  }, [room?.id, todo]);
  const canTasks = !!room && (room.tasks.length > 0 || !!p.project);
  const tab = (picked === 'tasks' && !canTasks) || (picked === 'git' && !p.project) ? 'rooms' : picked;
  const button = (id: typeof tab, icon: LucideIcon, label: string, count?: number) =>
    <Btn icon={icon} role="tab" aria-selected={open && tab === id} label={label} count={count || undefined} onClick={() => { setTab(id); if (!open) onToggle(true); }} />;
  return (
    <aside className={open ? 'tasks' : 'tasks shut'} aria-label="대화와 작업">
      <div className="tabs" role="tablist">
        {button('rooms', MessagesSquare, '대화 목록')}
        {canTasks && button('tasks', ListChecks, '분담표', todo)}
        {p.project && button('git', GitBranch, 'Git')}
        <span className="grow" />
        <Btn icon={open ? PanelRightClose : PanelRightOpen} aria-expanded={open} label={open ? '오른쪽 칸 접기' : '오른쪽 칸 펼치기'} onClick={() => onToggle(!open)} />
      </div>
      {open && (tab === 'git' && p.project ? <Git key={p.project.id} project={p.project} attempt={p.attempt} /> : tab === 'tasks' && room ? <Tasks key={room.id} room={room} {...p} onDiff={setDiff} /> : sessions)}
      {diff && <Diff {...diff} onClose={() => setDiff(null)} />}
    </aside>
  );
}

function Tasks({ room, project, agents, avatars, attempt, onDiff }: Props & { onDiff: (d: { title: string; text: string }) => void }) {
  const [git, setGit] = useState<GitStatus | null>(null);
  const todo = room.tasks.filter((t) => t.status === 'todo').length;
  useEffect(() => { if (project && todo) void window.api.git.status(project.id).then(setGit, () => setGit(null)); }, [project, todo]);
  if (!room.tasks.length) return <div className="blank"><Mark icon={ListChecks} size={34} label="회의가 끝나면 분담표가 여기에 나와요" /></div>;
  const blocked = !project ? '폴더 없는 대화라 실행할 수 없어요. 프로젝트에서 회의해 주세요.' : git && !git.repo ? 'Git 탭에서 git을 시작해야 실행할 수 있어요.' : git && !git.hasCommit ? 'Git 탭에서 첫 커밋을 해야 실행할 수 있어요.' : '';
  return (
    <>
      {room.tasks.map((t) => <TaskCard key={t.id} {...{ task: t, room, agents, avatars, attempt, onDiff }} />)}
      {todo > 0 && <div className="approve">
        {blocked && <Mark icon={TriangleAlert} className="warn" label={blocked} />}
        {!blocked && git && git.files.length > 0 && <Mark icon={TriangleAlert} className="warn" label={`커밋하지 않은 변경 ${git.files.length}개는 AI의 작업 폴더에 들어가지 않아요`} />}
        <Btn icon={Play} className="primary grow" count={todo} label={`승인하고 ${todo}개 실행`} disabled={!!blocked || !git} onClick={() => attempt(() => window.api.approve(room.id))} />
      </div>}
    </>
  );
}

function TaskCard({ task: t, room, agents, avatars, attempt, onDiff }: { task: Task; room: Room; agents: AgentId[]; avatars: AppState['avatars']; attempt: Attempt; onDiff: (d: { title: string; text: string }) => void }) {
  const [draft, setDraft] = useState<Task | null>(null);
  const [hand, setHand] = useState<{ to: AgentId; note: string } | null>(null);
  const [sure, setSure] = useState(false);
  const [open, setOpen] = useState(false);
  const api = window.api;
  const working = t.status === 'running' || t.status === 'review';
  if (draft) return (
    <article className="edit">
      <input aria-label="작업 이름" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
      <textarea aria-label="작업 내용" rows={5} value={draft.detail} onChange={(e) => setDraft({ ...draft, detail: e.target.value })} />
      <label><span className="sr">담당</span><select title="담당" value={draft.assignee} onChange={(e) => setDraft({ ...draft, assignee: e.target.value as AgentId })}>{[...new Set([...agents, draft.assignee])].map((a) => <option key={a} value={a}>{AGENT_NAME[a]}</option>)}</select></label>
      {room.tasks.filter((x) => x.id !== t.id && x.status !== 'discarded').map((x) => <label key={x.id} className="check"><input type="checkbox" checked={draft.dependsOn.includes(x.id)} onChange={(e) => setDraft({ ...draft, dependsOn: e.target.checked ? [...draft.dependsOn, x.id] : draft.dependsOn.filter((d) => d !== x.id) })} /><Clock size={13} aria-label="먼저 끝나야 하는 작업" />{x.title}</label>)}
      <div className="bar"><Btn icon={X} label="취소" onClick={() => setDraft(null)} /><Btn icon={Check} className="primary" label="저장" onClick={async () => { if (await attempt(() => api.editTask(room.id, t.id, draft))) setDraft(null); }} /></div>
    </article>
  );
  return (
    <article>
      <header><Avatar who={t.assignee} src={avatars[t.assignee]} size={26} /><strong className="grow">{t.title}</strong><Mark icon={STATUS_ICON[t.status]} label={STATUS[t.status]} className={`tag ${t.status}`} size={17} /></header>
      <p className={open ? '' : 'short'} onClick={() => setOpen(!open)}>{t.detail}</p>
      {t.dependsOn.length > 0 && <small className="line-icon" title="먼저 끝나야 하는 작업"><Clock size={13} aria-label="먼저" />{t.dependsOn.map((d) => room.tasks.find((x) => x.id === d)?.title ?? d).join(', ')}</small>}
      {t.error && <small className="bad">{t.error}</small>}
      {t.review && <span className="line-icon" title={`${AGENT_NAME[t.review.by]} 검토: ${t.review.text}`}><Avatar who={t.review.by} src={avatars[t.review.by]} size={18} />{/^\W*수정 필요/.test(t.review.text) ? <Mark icon={TriangleAlert} className="bad" label="수정 필요" /> : <Mark icon={Check} className="good" label="통과" />}</span>}
      {hand ? (
        <div className="hand">
          <select aria-label="맡길 AI" value={hand.to} onChange={(e) => setHand({ ...hand, to: e.target.value as AgentId })}>{agents.map((a) => <option key={a} value={a}>{AGENT_NAME[a]}{a === t.assignee ? ' (이어서)' : ''}</option>)}</select>
          <textarea aria-label="추가 지시" rows={3} placeholder="추가 지시" value={hand.note} onChange={(e) => setHand({ ...hand, note: e.target.value })} />
          <div className="bar"><Btn icon={X} label="취소" onClick={() => setHand(null)} /><Btn icon={Check} className="primary" label="맡기기" onClick={async () => { const h = hand; setHand(null); await attempt(() => api.handoff(room.id, t.id, h.to, h.note)); }} /></div>
        </div>
      ) : (
        <div className="bar" onMouseLeave={() => setSure(false)}>
          {t.status === 'todo' && <><Btn icon={Pencil} size={16} label="고치기" onClick={() => setDraft(t)} /><Btn icon={X} size={16} label="분담표에서 빼기" onClick={() => attempt(() => api.removeTask(room.id, t.id))} /></>}
          {working && <Btn icon={Square} size={16} className="danger" label="작업 멈추기" onClick={() => attempt(() => api.stopTask(room.id, t.id))} />}
          {t.worktree && t.status !== 'running' && <Btn icon={GitCompare} size={16} label="변경 보기" onClick={() => attempt(async () => onDiff({ title: t.title, text: await api.diff(room.id, t.id) }))} />}
          {(working || t.status === 'failed' || t.status === 'ready') && agents.length > 0 && <Btn icon={ArrowRightLeft} size={16} label={working ? '다른 AI에게 넘기기' : '더 시키기·넘기기'} onClick={() => setHand({ to: agents.includes(t.assignee) && !working ? t.assignee : agents.find((a) => a !== t.assignee) ?? agents[0], note: '' })} />}
          {['waiting', 'failed', 'ready'].includes(t.status) && <Btn icon={Trash2} size={16} className={`danger ${sure ? 'sure' : ''}`} label={sure ? '한 번 더 누르면 버려요' : '버리기'} onClick={() => (sure ? attempt(() => api.discard(room.id, t.id)) : setSure(true))} />}
          {t.status === 'ready' && <Btn icon={GitMerge} size={16} className="primary" label="합치기" onClick={() => attempt(() => api.merge(room.id, t.id))} />}
        </div>
      )}
    </article>
  );
}

function Diff({ title, text, onClose }: { title: string; text: string; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  const lines = text.split('\n');
  return (
    <dialog className="diff" ref={box} onClose={onClose} aria-label="변경 내용">
      <header><h2>{title}</h2><Btn icon={X} label="닫기" onClick={() => box.current?.close()} /></header>
      {!text.trim() ? <p>바뀐 파일이 없어요.</p> : <pre>{lines.slice(0, 5000).map((l, i) => <span key={i} className={l.startsWith('diff ') ? 'f' : /^(\+\+\+|---|index )/.test(l) ? 'm' : l[0] === '+' ? 'a' : l[0] === '-' ? 'd' : l.startsWith('@@') ? 'h' : ''}>{l || ' '}</span>)}</pre>}
      {lines.length > 5000 && <p>길어서 앞 5,000줄만 보여요.</p>}
    </dialog>
  );
}

function Git({ project, attempt }: { project: Project; attempt: Attempt }) {
  const [s, setS] = useState<GitStatus | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState('');
  const [url, setUrl] = useState('');
  const [name, setName] = useState(project.name.replace(/[^\w.-]/g, '-'));
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const git = window.api.git;
  const load = useCallback(async () => {
    const next = await window.api.git.status(project.id);
    setS(next);
    // 비밀 파일로 보이는 것은 직접 골라야만 들어간다
    setPicked(new Set(next.files.filter((f) => !f.risky).map((f) => f.path)));
  }, [project.id]);
  const [failed, setFailed] = useState(false);
  const first = useCallback(async () => { setFailed(false); setFailed(!(await attempt(load))); }, [load, attempt]);
  useEffect(() => { void first(); }, [first]);
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); const ok = await attempt(fn); await attempt2(load); setBusy(false); return ok; };
  const attempt2 = (fn: () => Promise<unknown>) => fn().catch(() => {});
  if (!s) return failed ? <Btn icon={RefreshCw} label="다시 불러오기" onClick={first} /> : <GitRows />;
  if (!s.repo) return <div className="blank"><Btn icon={GitBranch} size={30} className="primary" label="git 시작하기" hint="변경 기록을 남기고 AI의 작업을 합칠 수 있어요" disabled={busy} onClick={() => act(() => git.init(project.id))} /></div>;
  const risky = s.files.filter((f) => f.risky && picked.has(f.path));
  return (
    <div className="git">
      <div className="row"><GitBranch size={16} aria-hidden /><strong className="grow">{s.branch}</strong>
        {s.remote && <><Btn icon={ArrowDownToLine} size={16} count={s.behind} label="받기(pull)" disabled={busy || !s.upstream} onClick={() => act(() => git.pull(project.id))} /><Btn icon={ArrowUpFromLine} size={16} count={s.ahead} label="올리기(push)" disabled={busy || !s.hasCommit} onClick={() => act(() => git.push(project.id))} /></>}
        <Btn icon={RefreshCw} size={16} label="새로고침" disabled={busy} onClick={() => act(async () => {})} /></div>
      {s.remote ? <small>{s.remote}</small> : (
        <section>
          <div className="row"><input className="grow" aria-label="저장소 주소" placeholder="https://github.com/…" value={url} onChange={(e) => setUrl(e.target.value)} /><Btn icon={Link} size={16} label="이 GitHub 주소에 연결" disabled={busy || !url.trim()} onClick={() => act(() => git.connect(project.id, url))} /></div>
          <div className="row"><input className="grow" aria-label="새 저장소 이름" value={name} onChange={(e) => setName(e.target.value)} /><Btn icon={open ? Globe : Lock} size={16} className={open ? 'danger' : ''} label={open ? '공개: 누구나 볼 수 있어요' : '비공개: 나만 볼 수 있어요'} hint="누르면 바뀌어요" onClick={() => setOpen(!open)} /><Btn icon={Plus} size={16} label={`GitHub에 ${open ? '공개' : '비공개'} 저장소 새로 만들기`} disabled={busy || !name.trim()} onClick={() => act(() => git.create(project.id, name, open))} /></div>
        </section>
      )}
      <div className="files">{s.files.map((f) => <label key={f.path} className="check" title={f.path}><input type="checkbox" checked={picked.has(f.path)} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(f.path); else n.delete(f.path); return n; })} /><b>{f.code}</b>{f.risky && <Mark icon={ShieldAlert} className="bad" label="비밀 정보가 담긴 파일일 수 있어요" />}<span className={f.risky ? 'bad' : ''}>{f.path}</span></label>)}</div>
      {s.files.length > 0 && <>
        <textarea aria-label="커밋 메시지" rows={2} placeholder="커밋 메시지" value={message} onChange={(e) => setMessage(e.target.value)} />
        {risky.length > 0 && <small className="bad line-icon"><ShieldAlert size={14} aria-hidden />비밀 정보일 수 있는 파일 {risky.length}개 포함</small>}
        <Btn icon={Check} className="primary" count={picked.size} label={`${picked.size}개 커밋`} disabled={busy || !picked.size || !message.trim()} onClick={async () => { if (await act(() => git.commit(project.id, [...picked], message))) setMessage(''); }} />
      </>}
    </div>
  );
}
