import { Brain, Cpu, Download, Image, Info, KeyRound, Link, LogIn, Plus, RefreshCw, RotateCcw, Server, Sparkles, TriangleAlert, Unlink, X } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AGENTS, AGENT_NAME, BUILTIN, type AgentId, type AgentInfo, type AgentSetting, type AgentUpdate, type AppState } from '../core/types';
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

export function Settings({ state, infos, updates, checking, again, refresh, reload, onClose }: { state: AppState; infos: AgentInfo[]; updates: AgentUpdate[]; checking: boolean; again: boolean; refresh: () => Promise<void>; reload: () => Promise<void>; onClose: () => void }) {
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
  const photo = (who: AgentId | 'user') => (
    <span className="photo">
      <button type="button" className="pic" aria-label="프사 바꾸기" title="프사 바꾸기" onClick={() => { setTarget(who); picker.current?.click(); }}><Avatar who={who} src={state.avatars[who]} size={40} /><Image size={13} aria-hidden /></button>
      {state.avatars[who] && <Btn icon={RotateCcw} size={14} label="기본 프사로" onClick={() => attempt(() => window.api.setAvatar(who, null))} />}
    </span>
  );
  return (
    <dialog className="settings" ref={box} onClose={onClose} aria-label="설정">
      <header>{photo('user')}<span className="grow" /><Btn icon={Sparkles} aria-pressed={state.suggest} label={`다음 말 추천 ${state.suggest ? '켜짐' : '꺼짐'}`} hint="답이 끝나면 가벼운 모델을 한 번 더 불러서 한도를 조금 더 써요" onClick={() => attempt(() => window.api.setPrefs({ suggest: !state.suggest }))} /><Btn icon={RefreshCw} label={checking ? '연결 확인 중' : '연결 다시 확인'} className={checking ? 'spin' : ''} disabled={checking} onClick={() => attempt(refresh)} /><Btn icon={X} label="닫기" onClick={() => box.current?.close()} /></header>
      {error && <p className="bad" role="alert">{error}</p>}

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
          <section key={i.agent} className={connected ? '' : 'off'}>
            <div className="row">
              {photo(i.agent)}
              <strong className="grow">{AGENT_NAME[i.agent]} {!i.installed && <Mark icon={TriangleAlert} className="warn" label="CLI가 설치돼 있지 않아요" />}{i.error && <Mark icon={TriangleAlert} className="warn" label={i.error} />} {up?.current && <small>{up.current}</small>}{own && <small>{state.custom.find((c) => c.id === i.agent)?.url}</small>}</strong>
              {up?.available && <Btn icon={updating === i.agent ? RefreshCw : Download} className={`update ${updating === i.agent ? 'spin' : ''}`} disabled={!!updating} label={updating === i.agent ? `${AGENT_NAME[i.agent]} 업데이트 중` : `${AGENT_NAME[i.agent]} ${up.latest}로 업데이트`} hint="이 컴퓨터의 터미널과 오르카에서도 새 버전을 써요" onClick={() => update(i.agent)}>{up.latest}</Btn>}
              {!own && i.installed && !i.loggedIn && <Btn icon={LogIn} className="primary" label="로그인 창 열기" onClick={() => attempt(() => window.api.login(i.agent))} />}
              {i.loggedIn && (s.enabled ? <Btn icon={Unlink} className="danger" label="연결 해제" title="연결 해제 · 이 앱에서만 빠져요. 오르카나 터미널의 로그인은 그대로예요" onClick={() => set({ enabled: false })} /> : <Btn icon={Link} className="primary" label="연결" onClick={() => set({ enabled: true })} />)}
              {own && <Btn icon={X} className="danger" size={16} label={`${AGENT_NAME[i.agent]} 빼기`} hint="저장한 키를 지워요. 지난 대화는 남아요" onClick={() => attempt(async () => { await window.api.removeAgent(i.agent); await reload(); })} />}
            </div>
            {connected && <div className="row">
              <label title="모델"><Cpu size={16} aria-label="모델" />{own ? <ModelInput models={i.models.map((m) => m.id)} value={s.model} onPick={(m) => set({ model: m })} /> : <select value={s.model} onChange={(e) => set(withModel(i, s, e.target.value))}><option value="">{i.base.model ? `${i.base.model} (기본)` : '기본'}</option>{i.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}</label>
              {!own && <label title="추론 강도 · 높이면 더 오래 생각하고 한도도 더 써요"><Brain size={16} aria-label="추론 강도" /><select value={s.effort} onChange={(e) => set({ effort: e.target.value })}>{!mustPick && <option value="">{!s.model && i.base.effort ? `${EFFORT[i.base.effort] ?? i.base.effort} (기본)` : '기본'}</option>}{efforts.map((e) => <option key={e} value={e}>{EFFORT[e] ?? e}</option>)}</select></label>}
              {i.agent === 'codex' && <Mark icon={Info} label="코덱스가 파일을 읽거나 작업 폴더 안에서 돌리는 명령은 승인 없이 자체 샌드박스에서 실행돼요" />}
            </div>}
          </section>
        );
      })}
      <AddAgent attempt={attempt} onAdded={reload} />
      <h3><Server size={16} aria-label="SSH 서버" /><Mark icon={Info} label="키로 접속하는 서버만 돼요. 키 내용은 저장하지 않아요. AI는 여기 있는 서버에서 승인받은 명령만 실행해요" /></h3>
      {state.servers.map((s) => <div key={s.id} className="row"><strong className="grow">{s.name} <small>{s.target}:{s.port}</small></strong><Btn icon={X} className="danger" size={16} label={`${s.name} 서버 빼기`} onClick={() => attempt(() => window.api.removeServer(s.id))} /></div>)}
      <form className="row wrap" onSubmit={(e) => {
        e.preventDefault();
        setTesting(true);
        void attempt(() => window.api.addServer({ ...server, port: Number(server.port) })).then((ok) => { setTesting(false); if (ok) setServer(EMPTY); });
      }}>
        <input required aria-label="서버 이름" placeholder="홈서버" value={server.name} onChange={(e) => setServer({ ...server, name: e.target.value })} />
        <input required aria-label="서버 주소" placeholder="user@host" value={server.target} onChange={(e) => setServer({ ...server, target: e.target.value })} />
        <input required aria-label="포트" className="port" value={server.port} onChange={(e) => setServer({ ...server, port: e.target.value })} />
        <Btn icon={KeyRound} size={16} aria-pressed={!!server.keyPath} label={server.keyPath ? `키 파일: ${server.keyPath}` : '키 파일 고르기 (선택)'} onClick={() => attempt(async () => { const k = await window.api.pickKey(); if (k) setServer((s) => ({ ...s, keyPath: k })); })} />
        <Btn icon={testing ? RefreshCw : Plus} type="submit" size={16} className={`primary ${testing ? 'spin' : ''}`} disabled={testing} label={testing ? '접속 확인 중' : '접속 확인하고 추가'} />
      </form>
      <input ref={picker} type="file" accept="image/*" hidden onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) void attempt(async () => window.api.setAvatar(target, { name: f.name, data: await f.arrayBuffer() }));
      }} />
    </dialog>
  );
}
