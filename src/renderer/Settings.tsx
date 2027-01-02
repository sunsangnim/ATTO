import { ArrowLeft, Bot, ChevronRight, Download, House, Image, KeyRound, Link, LogIn, Palette, Plug, Plus, RefreshCw, RotateCcw, Search, Server, ShieldCheck, TriangleAlert, Unlink, X, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { version } from '../../package.json';
import { AGENTS, AGENT_NAME, APPROVALS, BUILTIN, type AgentId, type AgentInfo, type AgentSetting, type AgentUpdate, type AppState } from '../core/types';
import { APPROVAL } from './approval';
import { Avatar } from './Avatar';
import { AddAgent } from './AddAgent';
import { Btn, Mark } from './Btn';
import { SettingsRows, visibly } from './Skeleton';

export function useAgents() {
  const [infos, setInfos] = useState<AgentInfo[]>([]);
  const [checking, setChecking] = useState(true);
  /** 사용자가 새로고침을 눌러 다시 확인하는 중 */
  const [again, setAgain] = useState(false);
  const load = useCallback(async (force: boolean) => {
    setChecking(true);
    setAgain(force);
    try { setInfos(await (force ? visibly(window.api.agents(true)) : window.api.agents(false))); } finally { setChecking(false); setAgain(false); }
  }, []);
  useEffect(() => { void load(false); }, [load]);
  return { infos, checking, again, refresh: useCallback(() => load(true), [load]), reload: useCallback(() => load(false), [load]) };
}

/** 모델을 바꾼 설정. 새 모델에 없는 추론 강도는 버린다 */
export function withModel(i: AgentInfo, s: AgentSetting, id: string): AgentSetting {
  const next = i.models.find((m) => m.id === id);
  const fits = !next || next.efforts.includes(s.effort);
  return { ...s, model: id, effort: fits && s.effort ? s.effort : next && i.agent === 'gemini' ? (next.efforts.includes('medium') ? 'medium' : next.efforts[0] ?? '') : '' };
}

/** 모델이 수백 개인 곳도 있어서 글자를 쳐서 좁힌다 */
function ModelInput({ models, value, onPick }: { models: string[]; value: string; onPick: (m: string) => void }) {
  const [text, setText] = useState(value);
  const id = useId();
  useEffect(() => setText(value), [value]);
  return <><input list={id} aria-label="모델" value={text} onFocus={() => setText('')} onBlur={() => { const t = text.trim(); if (t && t !== value && (models.includes(t) || models.length < 2)) onPick(t); else setText(value); }} onChange={(e) => { setText(e.target.value); if (models.includes(e.target.value)) onPick(e.target.value); }} placeholder={value} /><datalist id={id}>{models.map((m) => <option key={m} value={m} />)}</datalist></>;
}

export const EFFORT: Record<string, string> = { low: '낮음', medium: '보통', high: '높음', xhigh: '매우 높음', max: '최대', ultra: '울트라', persistent: '지속' };
const EMPTY = { name: '', target: '', port: '22', keyPath: '' };

const PAGES = [
  { id: 'general', group: '', icon: House, name: '일반', hint: '', words: '내 사진 프사 프로필 다음 말 추천 버전' },
  { id: 'look', group: '', icon: Palette, name: '모양', hint: '', words: '화면 밝기 테마 시스템 밝게 어둡게 왼쪽 칸 오른쪽 칸' },
  { id: 'approval', group: 'AI', icon: ShieldCheck, name: '승인 모드', hint: 'AI가 하려는 일을 어디까지 묻지 않고 허용할지 정해요. 모든 대화와 작업에 적용돼요.', words: `권한 명령 파일 ${APPROVALS.map((a) => APPROVAL[a].name).join(' ')}` },
  { id: 'ai', group: 'AI', icon: Bot, name: 'AI 연결', hint: '연결한 AI만 대화와 회의에 나와요.', words: '모델 추론 강도 로그인 연결 해제 업데이트 사진 claude codex gemini' },
  { id: 'add', group: 'AI', icon: Plug, name: '다른 AI 추가', hint: 'OpenAI 호환 API면 다 연결돼요. 대화와 AI가 읽은 파일이 그 서버로 가고, 유료 API는 쓴 만큼 요금이 나와요. 키는 이 컴퓨터에 암호화해서 저장해요.', words: 'api 키 주소 ollama lm studio openrouter openai grok deepseek mistral groq' },
  { id: 'ssh', group: '연결', icon: Server, name: 'SSH 서버', hint: '키로 접속하는 서버만 돼요. 키 내용은 저장하지 않아요. AI는 여기 있는 서버에만, 승인 모드에 따라 명령을 보내요.', words: '원격 호스트 접속 키 포트' },
] as const satisfies readonly { id: string; group: string; icon: LucideIcon; name: string; hint: string; words: string }[];
export type Page = (typeof PAGES)[number]['id'];

/** 왼쪽에 이름과 설명, 오른쪽에 조작하는 것을 둔 한 줄 */
const Row = ({ icon, title, hint, children }: { icon?: ReactNode; title: ReactNode; hint?: ReactNode; children?: ReactNode }) => <div className="set-row">{icon}<div className="grow"><strong>{title}</strong>{hint && <small>{hint}</small>}</div>{children}</div>;
const Switch = ({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) => <button type="button" role="switch" className="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}><i /></button>;
const THEMES = { system: '시스템', light: '밝게', dark: '어둡게' } as const;

export function Settings({ first, state, infos, updates, checking, again, refresh, reload, onClose }: { first: Page; state: AppState; infos: AgentInfo[]; updates: AgentUpdate[]; checking: boolean; again: boolean; refresh: () => Promise<void>; reload: () => Promise<void>; onClose: () => void }) {
  const [chosen, setPage] = useState<Page>(first);
  const [query, setQuery] = useState('');
  const word = query.trim().toLowerCase();
  const names = infos.map((i) => AGENT_NAME[i.agent]).join(' ');
  const found = PAGES.filter((p) => `${p.name} ${p.words} ${p.id === 'ai' ? names : ''}`.toLowerCase().includes(word));
  // 찾는 동안에는 맞는 첫 화면을 보여준다
  const page = found.find((p) => p.id === chosen) ?? found[0] ?? PAGES.find((p) => p.id === chosen)!;
  const news = updates.some((u) => u.available && state.agents[u.agent]?.enabled);
  const [error, setError] = useState('');
  const [server, setServer] = useState(EMPTY);
  const [testing, setTesting] = useState(false);
  const [updating, setUpdating] = useState<AgentId | null>(null);
  const update = async (agent: AgentId) => { setUpdating(agent); await attempt(async () => { await window.api.updateAgent(agent); await refresh(); }); setUpdating(null); };
  const [target, setTarget] = useState<AgentId | 'user'>('user');
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  const attempt = async (fn: () => Promise<unknown>) => {
    try { setError(''); await fn(); return true; } catch (e) { setError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); return false; }
  };
  const pref = (p: Parameters<typeof window.api.setPrefs>[0]) => attempt(() => window.api.setPrefs(p));
  const photo = (who: AgentId | 'user', size = 40) => <button type="button" className="pic" aria-label="프사 바꾸기" title="프사 바꾸기" onClick={() => { setTarget(who); picker.current?.click(); }}><Avatar who={who} src={state.avatars[who]} size={size} /><Image size={13} aria-hidden /></button>;
  const reset = (who: AgentId | 'user') => state.avatars[who] && <Btn icon={RotateCcw} size={15} label="기본 프사로" onClick={() => attempt(() => window.api.setAvatar(who, null))} />;
  // 쓰던 내용이 남도록 다른 화면도 그려 둔 채 숨긴다
  const show = (id: Page, body: ReactNode, side?: ReactNode) => {
    const p = PAGES.find((x) => x.id === id)!;
    return <div key={id} hidden={page.id !== id}><div className="set-title"><h2 className="grow">{p.name}</h2>{side}</div>{p.hint && <p className="set-hint">{p.hint}</p>}{body}</div>;
  };
  return (
    <dialog className="settings" ref={box} onClose={onClose} aria-label="설정">
      <div className="set-nav" role="navigation" aria-label="설정 목록">
        <button type="button" className="back" onClick={() => box.current?.close()}><ArrowLeft size={16} aria-hidden />앱으로 돌아가기</button>
        <label className="set-find"><Search size={15} aria-hidden /><input aria-label="설정 검색" placeholder="설정 검색" value={query} onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.preventDefault(); setQuery(''); } if (e.key === 'Enter' && !e.nativeEvent.isComposing && found[0]) { setPage(page.id); setQuery(''); } }} /></label>
        {found.map((p, i) => <div key={p.id}>
          {p.group && p.group !== found[i - 1]?.group && <small>{p.group}</small>}
          <button type="button" aria-current={page.id === p.id ? 'page' : undefined} onClick={() => setPage(p.id)}><p.icon size={16} aria-hidden /><span className="grow">{p.name}</span>{p.id === 'ai' && news && <i className="new" role="img" aria-label="업데이트 있음" />}</button>
        </div>)}
        {!found.length && <small>찾는 설정이 없어요</small>}
      </div>
      <div className="set-main">
        <header><span>설정</span><ChevronRight size={14} aria-hidden /><strong className="grow">{page.name}</strong><Btn icon={X} label="닫기" onClick={() => box.current?.close()} /></header>
        <div className="set-body">
          {error && <p className="bad" role="alert">{error}</p>}
          {show('general', <div className="card">
            <Row title="내 사진" hint="대화에서 내 말 옆에 보여요">{reset('user')}{photo('user')}</Row>
            <Row title="다음 말 추천" hint="답이 끝나면 이어서 할 말을 추천해요. 가벼운 모델을 한 번 더 불러서 한도를 조금 더 써요"><Switch label="다음 말 추천" on={state.suggest} onChange={(suggest) => pref({ suggest })} /></Row>
            <Row title="버전"><span className="sub">ATTO {version}</span></Row>
          </div>)}
          {show('look', <div className="card">
            <Row title="화면 밝기" hint="시스템은 윈도우 설정을 따라가요"><div className="seg" role="group" aria-label="화면 밝기">{(Object.keys(THEMES) as (keyof typeof THEMES)[]).map((t) => <button key={t} type="button" aria-pressed={state.theme === t} onClick={() => pref({ theme: t })}>{THEMES[t]}</button>)}</div></Row>
            <Row title="왼쪽 칸" hint="프로젝트와 한도. 접으면 아이콘만 남아요"><Switch label="왼쪽 칸 펼치기" on={state.nav} onChange={(nav) => pref({ nav })} /></Row>
            <Row title="오른쪽 칸" hint="대화 목록, 분담표, Git"><Switch label="오른쪽 칸 펼치기" on={state.panel} onChange={(panel) => pref({ panel })} /></Row>
          </div>)}
          {show('approval', <div className="card" role="radiogroup" aria-label="승인 모드">{APPROVALS.map((m) => {
            const { icon: Icon, name, hint } = APPROVAL[m];
            return <label key={m} className={`set-row pick-row ${m === 'full' ? 'risky' : ''}`}><Icon size={18} aria-hidden /><div className="grow"><strong>{name}</strong><small>{hint}</small></div><input type="radio" name="approval" aria-label={name} checked={state.approval === m} onChange={() => pref({ approval: m })} /></label>;
          })}</div>)}
          {show('ai', <>
            {(again && !updating ? true : !infos.length && checking) && <SettingsRows count={infos.length || AGENTS.length} />}
            {(!again || updating) && infos.filter((i) => state.agents[i.agent]).map((i) => {
              const own = !BUILTIN.includes(i.agent);
              const up = updates.find((u) => u.agent === i.agent);
              const s = state.agents[i.agent];
              const set = (p: Partial<AgentSetting>) => attempt(() => window.api.setAgent(i.agent, { ...s, ...p }));
              const model = i.models.find((m) => m.id === s.model);
              const efforts = model?.efforts ?? i.efforts;
              // 제미나이는 모델 이름에 추론 강도가 붙어서 모델을 고르면 강도도 정해야 한다
              const mustPick = i.agent === 'gemini' && !!s.model;
              const connected = i.loggedIn && s.enabled;
              return (
                <section key={i.agent} className={`card ${connected ? '' : 'off'}`}>
                  <Row icon={photo(i.agent)} title={<>{AGENT_NAME[i.agent]} {!i.installed && <Mark icon={TriangleAlert} className="warn" label="CLI가 설치돼 있지 않아요" />}{i.error && <Mark icon={TriangleAlert} className="warn" label={i.error} />}</>} hint={own ? state.custom.find((c) => c.id === i.agent)?.url : !i.installed ? 'CLI가 설치돼 있지 않아요' : [up?.current, !i.loggedIn ? '로그인이 필요해요' : s.enabled ? '연결됨' : '연결 안 함'].filter(Boolean).join(' · ')}>
                    {reset(i.agent)}
                    {up?.available && <Btn icon={updating === i.agent ? RefreshCw : Download} className={`update ${updating === i.agent ? 'spin' : ''}`} disabled={!!updating} label={updating === i.agent ? `${AGENT_NAME[i.agent]} 업데이트 중` : `${AGENT_NAME[i.agent]} ${up.latest}로 업데이트`} hint="이 컴퓨터의 터미널과 오르카에서도 새 버전을 써요" onClick={() => update(i.agent)}>{up.latest}</Btn>}
                    {!own && i.installed && !i.loggedIn && <Btn icon={LogIn} className="primary" size={16} label="로그인 창 열기" onClick={() => attempt(() => window.api.login(i.agent))}>로그인</Btn>}
                    {i.loggedIn && (s.enabled ? <Btn icon={Unlink} size={16} className="line" label="연결 해제" title="연결 해제 · 이 앱에서만 빠져요. 오르카나 터미널의 로그인은 그대로예요" onClick={() => set({ enabled: false })}>연결 해제</Btn> : <Btn icon={Link} size={16} className="primary" label="연결" onClick={() => set({ enabled: true })}>연결</Btn>)}
                    {own && <Btn icon={X} className="danger" size={16} label={`${AGENT_NAME[i.agent]} 빼기`} hint="저장한 키를 지워요. 지난 대화는 남아요" onClick={() => attempt(async () => { await window.api.removeAgent(i.agent); await reload(); })} />}
                  </Row>
                  {connected && <>
                    <Row title="모델">{own ? <ModelInput models={i.models.map((m) => m.id)} value={s.model} onPick={(m) => set({ model: m })} /> : <select aria-label={`${AGENT_NAME[i.agent]} 모델`} value={s.model} onChange={(e) => set(withModel(i, s, e.target.value))}><option value="">{i.base.model ? `${i.base.model} (기본)` : '기본'}</option>{i.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}</Row>
                    {!own && <Row title="추론 강도" hint="높이면 더 오래 생각하고 한도도 더 써요"><select aria-label={`${AGENT_NAME[i.agent]} 추론 강도`} value={s.effort} onChange={(e) => set({ effort: e.target.value })}>{!mustPick && <option value="">{!s.model && i.base.effort ? `${EFFORT[i.base.effort] ?? i.base.effort} (기본)` : '기본'}</option>}{efforts.map((e) => <option key={e} value={e}>{EFFORT[e] ?? e}</option>)}</select></Row>}
                    {i.agent === 'codex' && <p className="set-note">코덱스가 파일을 읽거나 작업 폴더 안에서 돌리는 명령은 승인 없이 자체 샌드박스에서 실행돼요.</p>}
                  </>}
                </section>
              );
            })}
          </>, <Btn icon={RefreshCw} label={checking ? '연결 확인 중' : '연결 다시 확인'} className={checking ? 'spin' : ''} disabled={checking} onClick={() => attempt(refresh)} />)}
          {show('add', <AddAgent attempt={attempt} onAdded={async () => { await reload(); setQuery(''); setPage('ai'); }} />)}
          {show('ssh', <>
            {state.servers.length > 0 && <div className="card">{state.servers.map((s) => <Row key={s.id} icon={<Server size={18} aria-hidden />} title={s.name} hint={`${s.target}:${s.port}`}><Btn icon={X} className="danger" size={16} label={`${s.name} 서버 빼기`} onClick={() => attempt(() => window.api.removeServer(s.id))} /></Row>)}</div>}
            <form className="card form" onSubmit={(e) => {
              e.preventDefault();
              setTesting(true);
              void attempt(() => window.api.addServer({ ...server, port: Number(server.port) })).then((ok) => { setTesting(false); if (ok) setServer(EMPTY); });
            }}>
              <label><span>이름</span><input required aria-label="서버 이름" placeholder="홈서버" value={server.name} onChange={(e) => setServer({ ...server, name: e.target.value })} /></label>
              <label><span>주소</span><input required aria-label="서버 주소" placeholder="user@host" value={server.target} onChange={(e) => setServer({ ...server, target: e.target.value })} /></label>
              <label><span>포트</span><input required aria-label="포트" value={server.port} onChange={(e) => setServer({ ...server, port: e.target.value })} /></label>
              <div className="field"><span>키 파일</span><Btn icon={KeyRound} size={16} className="file-key" label={server.keyPath ? `키 파일: ${server.keyPath}` : '키 파일 고르기 (선택)'} onClick={() => attempt(async () => { const k = await window.api.pickKey(); if (k) setServer((s) => ({ ...s, keyPath: k })); })}>{server.keyPath || '고르기 (선택)'}</Btn></div>
              <Btn icon={testing ? RefreshCw : Plus} type="submit" size={16} className={`primary ${testing ? 'spin' : ''}`} disabled={testing} label={testing ? '접속 확인 중' : '접속 확인하고 추가'}>{testing ? '접속 확인 중' : '접속 확인하고 추가'}</Btn>
            </form>
          </>)}
        </div>
      </div>
      <input ref={picker} type="file" accept="image/*" hidden onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) void attempt(async () => window.api.setAvatar(target, { name: f.name, data: await f.arrayBuffer() }));
      }} />
    </dialog>
  );
}
