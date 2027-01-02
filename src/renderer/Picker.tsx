import { Brain, Check, ChevronDown, FilePenLine, Hand, RefreshCw, Search, ShieldAlert, ShieldCheck, UserCog, Users, type LucideIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AGENT_NAME, APPROVALS, chatTarget, type AgentId, type AgentInfo, type Approval, type AppState } from '../core/types';
import { Avatar } from './Avatar';
import { Btn } from './Btn';
import { ModelRows, PickSkeleton } from './Skeleton';
import { EFFORT, withModel } from './Settings';

const APPROVAL: Record<Approval, { icon: LucideIcon; name: string; hint: string }> = {
  ask: { icon: Hand, name: '승인 요청', hint: '파일 수정과 명령을 매번 물어봐요' },
  edit: { icon: FilePenLine, name: '편집 허용', hint: '프로젝트 파일은 바로 고치고, 명령은 물어봐요' },
  auto: { icon: ShieldCheck, name: '대신 승인', hint: '읽기 명령은 바로, 나머지는 다른 AI가 보고 허용해요. 위험하거나 애매하면 물어봐요' },
  full: { icon: ShieldAlert, name: '전체 액세스', hint: '파일 수정, 명령, SSH, 사이트를 묻지 않고 허용해요' },
};

/** 지금 쓰는 모델. 고르지 않았으면 CLI의 기본 모델이다 */
export function modelOf(state: AppState, i: AgentInfo) {
  const { model } = state.agents[i.agent];
  const found = i.models.find((m) => (model ? m.id === model : m.name === i.base.model));
  return { found, name: found?.name ?? (model || i.base.model || '기본') };
}

/** 입력창에서 답할 AI와 모델, 추론 강도를 고른다. 회의에는 모두 참여하므로 모델만 바꾼다 */
export function Picker({ state, infos, agents, checking, again, meeting, refresh, onSettings, attempt }: {
  state: AppState; infos: AgentInfo[]; agents: AgentId[]; checking: boolean; again: boolean; meeting: boolean;
  refresh: () => Promise<void>; onSettings: () => void; attempt: (fn: () => Promise<unknown>) => Promise<boolean>;
}) {
  const target = chatTarget(state.chatWith, agents);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<AgentId | 'all'>('all');
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  // 위쪽 자리가 모자라면 제목줄에 가리지 않을 만큼 내린다
  const fit = () => {
    const p = pop.current;
    if (!p) return;
    p.style.marginBottom = '';
    const over = 44 - p.getBoundingClientRect().top;
    if (over > 0) p.style.marginBottom = `${-over}px`;
  };
  useLayoutEffect(fit);
  useEffect(() => { window.addEventListener('resize', fit); return () => window.removeEventListener('resize', fit); }, []);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  if (!agents.length && checking) return <PickSkeleton />;
  if (!agents.length) return <Btn icon={UserCog} label="연결된 AI 없음" hint="설정 열기" onClick={onSettings} />;
  const everyone = meeting || target.length > 1;
  const list = agents.map((a) => infos.find((i) => i.agent === a)!);
  const nameOf = (a: AgentId) => modelOf(state, list.find((i) => i.agent === a)!).name;
  const canAll = !meeting && agents.length > 1;
  const shown = agents.includes(tab as AgentId) || (tab === 'all' && canAll) ? tab : agents[0];
  const word = query.trim().toLowerCase();
  const rows = list.filter((i) => word || i.agent === shown).flatMap((i) => i.models.map((m) => ({ i, m })))
    .filter(({ i, m }) => `${AGENT_NAME[i.agent]} ${i.agent} ${m.name}`.toLowerCase().includes(word));
  const close = () => { setOpen(false); button.current?.focus(); };
  const pick = (i: AgentInfo, id: string) => attempt(async () => {
    await window.api.setAgent(i.agent, withModel(i, state.agents[i.agent], id));
    if (!meeting) await window.api.setPrefs({ chatWith: i.agent });
    setTab(i.agent);
    setQuery('');
  });
  const pickAll = () => attempt(async () => { await window.api.setPrefs({ chatWith: 'all' }); close(); });

  const info = list.find((i) => i.agent === shown);
  const setting = info && state.agents[info.agent];
  const found = info && modelOf(state, info).found;
  // 제미나이는 모델을 고르면 강도도 정해야 해서 "기본"이 없다
  const stops = info && setting ? [...(info.agent === 'gemini' && setting.model ? [] : ['']), ...(found?.efforts ?? info.efforts)] : [];
  const label = (e: string) => (e ? EFFORT[e] ?? e : info && !setting?.model && info.base.effort ? `${EFFORT[info.base.effort] ?? info.base.effort} (기본)` : '기본');

  return (
    <div className="picker" ref={box} onKeyDown={(e) => {
      if (e.key === 'Escape' && open) { e.stopPropagation(); close(); }
      if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && (e.target as HTMLElement).getAttribute('type') !== 'range') {
        const all = [...box.current!.querySelectorAll<HTMLElement>('.models button')];
        const at = all.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        all[Math.max(0, Math.min(all.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
      }
    }}>
      <button ref={button} type="button" className="ib pick" aria-haspopup="dialog" aria-expanded={open} aria-label={everyone ? 'AI 모델 고르기' : `답할 AI: ${AGENT_NAME[target[0]]} ${nameOf(target[0])}`}
        title={(everyone ? agents : target).map((a) => `${AGENT_NAME[a]}: ${nameOf(a)}`).join('\n')}
        onClick={() => { setTab(everyone ? (canAll ? 'all' : agents[0]) : target[0]); setQuery(''); setOpen(!open); }}>
        <span className="stack">{(everyone ? agents : target).map((a) => <Avatar key={a} who={a} src={state.avatars[a]} size={22} />)}</span>
        {!everyone && <span className="name">{nameOf(target[0])}</span>}
        {state.approval === 'full' && <ShieldAlert className="risky" size={15} role="img" aria-label="전체 액세스 켜짐" />}
        <ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <div className="pop" ref={pop} role="dialog" aria-label="AI와 모델 고르기">
          <header>
            <Search size={15} aria-hidden />
            <input autoFocus aria-label="모델 검색" placeholder="모델 검색" value={query} onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); if (word && rows[0]) void pick(rows[0].i, rows[0].m.id); } }} />
            <Btn icon={RefreshCw} size={15} label={checking ? '모델 확인 중' : '모델 다시 확인'} className={checking ? 'spin' : ''} disabled={checking} onClick={() => attempt(refresh)} />
          </header>
          <div className="cols">
            <div className="rail" role="group" aria-label="AI">
              {agents.map((a) => <button key={a} type="button" className="ib" aria-label={AGENT_NAME[a]} title={AGENT_NAME[a]} aria-pressed={!word && shown === a} onClick={() => { setTab(a); setQuery(''); }}><Avatar who={a} src={state.avatars[a]} size={22} /></button>)}
              {canAll && <Btn icon={Users} label="모두" hint="연결된 AI가 다 답해요" aria-pressed={!word && shown === 'all'} onClick={() => { setTab('all'); setQuery(''); }} />}
            </div>
            <div className="models">
              {again ? <ModelRows /> : !word && shown === 'all'
                ? <button type="button" aria-pressed={everyone} onClick={pickAll}><span className="grow">모두</span>{everyone && <Check size={16} aria-hidden />}</button>
                : rows.map(({ i, m }) => {
                  const on = modelOf(state, i).found?.id === m.id && (meeting || (target.length === 1 && target[0] === i.agent));
                  return <button key={i.agent + m.id} type="button" aria-pressed={on} onClick={() => pick(i, m.id)}>{word && <Avatar who={i.agent} src={state.avatars[i.agent]} size={18} />}<span className="grow">{m.name}</span>{on && <Check size={16} aria-hidden />}</button>;
                })}
              {!again && (word || shown !== 'all') && !rows.length && (checking ? <ModelRows /> : <small>모델이 없어요</small>)}
            </div>
          </div>
          {!word && info && setting && stops.length > 1 && (
            <footer title="추론 강도 · 높이면 더 오래 생각하고 한도도 더 써요">
              <Brain size={16} aria-hidden /><span>{label(setting.effort)}</span>
              <input type="range" aria-label={`${AGENT_NAME[info.agent]} 추론 강도`} aria-valuetext={label(setting.effort)} min={0} max={stops.length - 1} step={1} value={Math.max(0, stops.indexOf(setting.effort))}
                onChange={(e) => attempt(() => window.api.setAgent(info.agent, { ...setting, effort: stops[Number(e.target.value)] }))} />
            </footer>
          )}
          <div className="approval" role="group" aria-label="승인 모드">
            {APPROVALS.map((m) => {
              const { icon: Icon, name, hint } = APPROVAL[m];
              return <button key={m} type="button" className={m === 'full' ? 'risky' : ''} aria-pressed={state.approval === m} title={`${name} · ${hint}`} onClick={() => attempt(() => window.api.setPrefs({ approval: m }))}><Icon size={16} aria-hidden /><span>{name}</span></button>;
            })}
          </div>
        </div>
      )}
    </div>
  );
}
