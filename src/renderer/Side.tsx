import { useCallback, useEffect, useRef, useState } from 'react';
import { AGENT_NAME, type AgentId, type AppState, type GitStatus, type Project, type Room, type Task, type TaskStatus } from '../core/types';
import { Avatar } from './Avatar';

type Attempt = (fn: () => Promise<unknown>) => Promise<boolean>;
interface Props { room: Room; project?: Project; agents: AgentId[]; avatars: AppState['avatars']; attempt: Attempt }
const STATUS: Record<TaskStatus, string> = { todo: '승인 전', waiting: '순서 기다림', running: '작업 중', review: '검토 중', ready: '합치기 대기', failed: '멈춤', merged: '합침', discarded: '버림' };

export function Side(p: Props) {
  const [tab, setTab] = useState<'tasks' | 'git'>('tasks');
  const [diff, setDiff] = useState<{ title: string; text: string } | null>(null);
  return (
    <aside className="tasks">
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'tasks'} onClick={() => setTab('tasks')}>분담표</button>
        {p.project && <button role="tab" aria-selected={tab === 'git'} onClick={() => setTab('git')}>Git</button>}
      </div>
      {tab === 'git' && p.project ? <Git key={p.project.id} project={p.project} attempt={p.attempt} /> : <Tasks {...p} onDiff={setDiff} />}
      {diff && <Diff {...diff} onClose={() => setDiff(null)} />}
    </aside>
  );
}

function Tasks({ room, project, agents, avatars, attempt, onDiff }: Props & { onDiff: (d: { title: string; text: string }) => void }) {
  const [git, setGit] = useState<GitStatus | null>(null);
  const todo = room.tasks.filter((t) => t.status === 'todo').length;
  useEffect(() => { if (project && todo) void window.api.git.status(project.id).then(setGit, () => setGit(null)); }, [project, todo]);
  if (!room.tasks.length) return <p className="hint">회의가 끝나면 누가 무엇을 할지 여기에 나와요.</p>;
  const blocked = !project ? '폴더 없는 대화라 실행할 수 없어요. 프로젝트에서 회의해 주세요.' : git && !git.repo ? 'Git 탭에서 git을 시작해야 실행할 수 있어요.' : git && !git.hasCommit ? 'Git 탭에서 첫 커밋을 해야 실행할 수 있어요.' : '';
  return (
    <>
      {room.tasks.map((t) => <TaskCard key={t.id} {...{ task: t, room, agents, avatars, attempt, onDiff }} />)}
      {todo > 0 && <div className="approve">
        {blocked && <small>{blocked}</small>}
        {!blocked && git && git.files.length > 0 && <small>커밋하지 않은 변경 {git.files.length}개는 AI의 작업 폴더에 들어가지 않아요.</small>}
        <button className="primary wide" disabled={!!blocked || !git} onClick={() => attempt(() => window.api.approve(room.id))}>승인하고 {todo}개 실행</button>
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
      <label>담당 <select value={draft.assignee} onChange={(e) => setDraft({ ...draft, assignee: e.target.value as AgentId })}>{[...new Set([...agents, draft.assignee])].map((a) => <option key={a} value={a}>{AGENT_NAME[a]}</option>)}</select></label>
      {room.tasks.filter((x) => x.id !== t.id && x.status !== 'discarded').map((x) => <label key={x.id} className="check"><input type="checkbox" checked={draft.dependsOn.includes(x.id)} onChange={(e) => setDraft({ ...draft, dependsOn: e.target.checked ? [...draft.dependsOn, x.id] : draft.dependsOn.filter((d) => d !== x.id) })} />"{x.title}" 다음에</label>)}
      <div className="bar"><button onClick={() => setDraft(null)}>취소</button><button className="primary" onClick={async () => { if (await attempt(() => api.editTask(room.id, t.id, draft))) setDraft(null); }}>저장</button></div>
    </article>
  );
  return (
    <article>
      <header><Avatar who={t.assignee} src={avatars[t.assignee]} size={26} /><strong className="grow">{t.title}</strong><span className={`tag ${t.status}`}>{STATUS[t.status]}</span></header>
      <p className={open ? '' : 'short'} onClick={() => setOpen(!open)}>{t.detail}</p>
      <small>{AGENT_NAME[t.assignee]}{t.dependsOn.length > 0 && ` · 먼저: ${t.dependsOn.map((d) => room.tasks.find((x) => x.id === d)?.title ?? d).join(', ')}`}</small>
      {t.error && <small className="bad">{t.error}</small>}
      {t.review && <small className={/^\W*수정 필요/.test(t.review.text) ? 'bad' : 'good'}>{AGENT_NAME[t.review.by]} 검토: {t.review.text.split('\n')[0].replace(/[*#]/g, '')}</small>}
      {hand ? (
        <div className="hand">
          <select aria-label="맡길 AI" value={hand.to} onChange={(e) => setHand({ ...hand, to: e.target.value as AgentId })}>{agents.map((a) => <option key={a} value={a}>{AGENT_NAME[a]}{a === t.assignee ? ' (이어서)' : ''}</option>)}</select>
          <textarea aria-label="추가 지시" rows={3} placeholder="추가 지시 (선택). 지금까지의 보고와 검토는 자동으로 전달돼요" value={hand.note} onChange={(e) => setHand({ ...hand, note: e.target.value })} />
          <div className="bar"><button onClick={() => setHand(null)}>취소</button><button className="primary" onClick={async () => { const h = hand; setHand(null); await attempt(() => api.handoff(room.id, t.id, h.to, h.note)); }}>맡기기</button></div>
        </div>
      ) : (
        <div className="bar" onMouseLeave={() => setSure(false)}>
          {t.status === 'todo' && <><button onClick={() => setDraft(t)}>고치기</button><button onClick={() => attempt(() => api.removeTask(room.id, t.id))}>빼기</button></>}
          {working && <button className="danger" onClick={() => attempt(() => api.stopTask(room.id, t.id))}>멈추기</button>}
          {t.worktree && t.status !== 'running' && <button onClick={() => attempt(async () => onDiff({ title: t.title, text: await api.diff(room.id, t.id) }))}>변경 보기</button>}
          {(working || t.status === 'failed' || t.status === 'ready') && agents.length > 0 && <button onClick={() => setHand({ to: agents.includes(t.assignee) && !working ? t.assignee : agents.find((a) => a !== t.assignee) ?? agents[0], note: '' })}>{working ? '넘기기' : '더 시키기·넘기기'}</button>}
          {['waiting', 'failed', 'ready'].includes(t.status) && <button className="danger" onClick={() => (sure ? attempt(() => api.discard(room.id, t.id)) : setSure(true))}>{sure ? '정말 버릴까요?' : '버리기'}</button>}
          {t.status === 'ready' && <button className="primary" onClick={() => attempt(() => api.merge(room.id, t.id))}>합치기</button>}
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
      <header><h2>{title}</h2><button onClick={() => box.current?.close()}>닫기</button></header>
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
  useEffect(() => { void attempt(load); }, [load, attempt]);
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); const ok = await attempt(fn); await attempt2(load); setBusy(false); return ok; };
  const attempt2 = (fn: () => Promise<unknown>) => fn().catch(() => {});
  if (!s) return <p className="hint">확인하고 있어요…</p>;
  if (!s.repo) return <><p className="hint">이 폴더는 아직 git을 쓰지 않아요. 시작하면 변경 기록을 남기고, AI의 작업을 안전하게 합칠 수 있어요.</p><button className="primary wide" disabled={busy} onClick={() => act(() => git.init(project.id))}>git 시작하기</button></>;
  const risky = s.files.filter((f) => f.risky && picked.has(f.path));
  return (
    <div className="git">
      <div className="row"><strong className="grow">{s.branch}</strong><button disabled={busy} onClick={() => act(async () => {})}>새로고침</button></div>
      <small>{s.remote || 'GitHub에 연결되지 않았어요'}{s.upstream && ` · 올릴 커밋 ${s.ahead}, 받을 커밋 ${s.behind}`}</small>
      {s.remote ? <div className="bar"><button disabled={busy || !s.upstream} onClick={() => act(() => git.pull(project.id))}>받기(pull)</button><button disabled={busy || !s.hasCommit} onClick={() => act(() => git.push(project.id))}>올리기(push)</button></div> : (
        <section>
          <h3>GitHub 연결</h3>
          <input aria-label="저장소 주소" placeholder="https://github.com/…" value={url} onChange={(e) => setUrl(e.target.value)} />
          <button disabled={busy || !url.trim()} onClick={() => act(() => git.connect(project.id, url))}>이 주소에 연결</button>
          <input aria-label="새 저장소 이름" value={name} onChange={(e) => setName(e.target.value)} />
          <label className="check"><input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} />누구나 볼 수 있게 공개</label>
          <button disabled={busy || !name.trim()} onClick={() => act(() => git.create(project.id, name, open))}>{open ? '공개' : '비공개'} 저장소 새로 만들기</button>
        </section>
      )}
      <h3>바뀐 파일 {s.files.length}개</h3>
      <div className="files">{s.files.map((f) => <label key={f.path} className="check" title={f.path}><input type="checkbox" checked={picked.has(f.path)} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(f.path); else n.delete(f.path); return n; })} /><b>{f.code}</b><span className={f.risky ? 'bad' : ''}>{f.path}{f.risky && ' (비밀 파일일 수 있어요)'}</span></label>)}</div>
      {s.files.length > 0 && <>
        <textarea aria-label="커밋 메시지" rows={2} placeholder="커밋 메시지" value={message} onChange={(e) => setMessage(e.target.value)} />
        {risky.length > 0 && <small className="bad">비밀 정보가 담겼을 수 있는 파일 {risky.length}개를 골랐어요.</small>}
        <button className="primary wide" disabled={busy || !picked.size || !message.trim()} onClick={async () => { if (await act(() => git.commit(project.id, [...picked], message))) setMessage(''); }}>{picked.size}개 커밋</button>
      </>}
    </div>
  );
}
