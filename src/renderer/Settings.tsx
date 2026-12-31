import { useCallback, useEffect, useRef, useState } from 'react';
import { AGENT_NAME, type AgentId, type AgentInfo, type AgentSetting, type AppState } from '../core/types';
import { Avatar } from './Avatar';

export function useAgents() {
  const [infos, setInfos] = useState<AgentInfo[]>([]);
  const [checking, setChecking] = useState(true);
  const load = useCallback(async (again: boolean) => {
    setChecking(true);
    try { setInfos(await window.api.agents(again)); } finally { setChecking(false); }
  }, []);
  useEffect(() => { void load(false); }, [load]);
  return { infos, checking, refresh: useCallback(() => load(true), [load]) };
}

const EFFORT: Record<string, string> = { low: '낮음', medium: '보통', high: '높음', xhigh: '매우 높음', max: '최대', ultra: '울트라', persistent: '지속' };
const EMPTY = { name: '', target: '', port: '22', keyPath: '' };

export function Settings({ state, infos, checking, refresh, onClose }: { state: AppState; infos: AgentInfo[]; checking: boolean; refresh: () => Promise<void>; onClose: () => void }) {
  const [error, setError] = useState('');
  const [server, setServer] = useState(EMPTY);
  const [testing, setTesting] = useState(false);
  const [target, setTarget] = useState<AgentId | 'user'>('user');
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  const attempt = async (fn: () => Promise<unknown>) => {
    try { setError(''); await fn(); return true; } catch (e) { setError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); return false; }
  };
  const photo = (who: AgentId | 'user') => (
    <span className="photo">
      <Avatar who={who} src={state.avatars[who]} size={40} />
      <button onClick={() => { setTarget(who); picker.current?.click(); }}>프사 바꾸기</button>
      {state.avatars[who] && <button onClick={() => attempt(() => window.api.setAvatar(who, null))}>기본으로</button>}
    </span>
  );
  return (
    <dialog className="settings" ref={box} onClose={onClose} aria-label="설정">
      <header><h2>설정</h2><button onClick={() => box.current?.close()}>닫기</button></header>
      {error && <p className="bad" role="alert">{error}</p>}

      <h3>AI 연결 <button disabled={checking} onClick={() => attempt(refresh)}>{checking ? '확인 중…' : '다시 확인'}</button></h3>
      {infos.map((i) => {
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
              <strong className="grow">{AGENT_NAME[i.agent]} <small>{!i.installed ? 'CLI가 설치돼 있지 않아요' : !i.loggedIn ? '로그인이 필요해요' : s.enabled ? '연결됨' : '연결 해제됨'}</small></strong>
              {i.installed && !i.loggedIn && <button className="primary" onClick={() => attempt(() => window.api.login(i.agent))}>로그인 창 열기</button>}
              {i.loggedIn && (s.enabled ? <button className="danger" onClick={() => set({ enabled: false })}>연결 해제</button> : <button className="primary" onClick={() => set({ enabled: true })}>연결</button>)}
            </div>
            {connected && <div className="row">
              <label>모델 <select value={s.model} onChange={(e) => {
                const next = i.models.find((m) => m.id === e.target.value);
                const fits = !next || next.efforts.includes(s.effort);
                void set({ model: e.target.value, effort: fits && s.effort ? s.effort : next && i.agent === 'gemini' ? (next.efforts.includes('medium') ? 'medium' : next.efforts[0] ?? '') : '' });
              }}><option value="">CLI 기본값</option>{i.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
              <label>추론 강도 <select value={s.effort} onChange={(e) => set({ effort: e.target.value })}>{!mustPick && <option value="">CLI 기본값</option>}{efforts.map((e) => <option key={e} value={e}>{EFFORT[e] ?? e}</option>)}</select></label>
            </div>}
          </section>
        );
      })}
      <p className="hint">연결 해제는 이 앱에서만 빼는 거예요. 오르카나 터미널의 로그인은 그대로예요. 추론 강도를 높이면 더 오래 생각하고 한도도 더 써요.</p>

      <h3>SSH 서버</h3>
      {state.servers.map((s) => <div key={s.id} className="row"><strong className="grow">{s.name} <small>{s.target}:{s.port}</small></strong><button className="danger" onClick={() => attempt(() => window.api.removeServer(s.id))}>빼기</button></div>)}
      <form className="row wrap" onSubmit={(e) => {
        e.preventDefault();
        setTesting(true);
        void attempt(() => window.api.addServer({ ...server, port: Number(server.port) })).then((ok) => { setTesting(false); if (ok) setServer(EMPTY); });
      }}>
        <input required aria-label="서버 이름" placeholder="이름 (예: 홈서버)" value={server.name} onChange={(e) => setServer({ ...server, name: e.target.value })} />
        <input required aria-label="서버 주소" placeholder="사용자@주소" value={server.target} onChange={(e) => setServer({ ...server, target: e.target.value })} />
        <input required aria-label="포트" className="port" value={server.port} onChange={(e) => setServer({ ...server, port: e.target.value })} />
        <button type="button" onClick={() => attempt(async () => { const k = await window.api.pickKey(); if (k) setServer((s) => ({ ...s, keyPath: k })); })}>{server.keyPath ? server.keyPath.split(/[\\/]/).at(-1) : '키 파일 (선택)'}</button>
        <button className="primary" disabled={testing}>{testing ? '접속 확인 중…' : '확인하고 추가'}</button>
      </form>
      <p className="hint">키로 접속하는 서버만 돼요. 키 내용은 저장하지 않고 파일 위치만 기억해요. AI는 여기 있는 서버에만, 승인받은 명령만 실행할 수 있어요.</p>

      <h3>나</h3>
      {photo('user')}
      <input ref={picker} type="file" accept="image/*" hidden onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) void attempt(async () => window.api.setAvatar(target, { name: f.name, data: await f.arrayBuffer() }));
      }} />
    </dialog>
  );
}
