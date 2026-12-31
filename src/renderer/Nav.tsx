import { Check, ChevronDown, ChevronRight, Ellipsis, FolderMinus, Layers, MessagesSquare, PencilLine, Plus, Ungroup } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { AppState, Group, Project, RoomSummary } from '../core/types';
import { Btn } from './Btn';
import { Dot } from './Sessions';

type Attempt = (fn: () => Promise<unknown>) => Promise<boolean>;
const DRAG = 'application/x-ai-meeting-project';
const DRAG_GROUP = 'application/x-ai-meeting-group';
/** 이름마다 늘 같은 색 */
const hue = (name: string) => [...name].reduce((n, c) => (n * 31 + c.codePointAt(0)!) % 360, 7);
/** 마우스가 아래쪽 절반에 있으면 뒤에 놓는다 */
const below = (e: DragEvent) => { const r = e.currentTarget.getBoundingClientRect(); return e.clientY > r.top + r.height / 2; };

/** 프로젝트 머리글자. 이름이 없으면 폴더 없는 대화다 */
export const Badge = ({ name }: { name?: string }) => <span className="badge">{name ? <span className="initial" style={{ '--hue': hue(name) } as CSSProperties} aria-hidden>{[...name][0]?.toUpperCase()}</span> : <MessagesSquare size={15} aria-hidden />}</span>;

/** 접은 왼쪽 칸. 프로젝트 머리글자만 펼친 목록과 같은 순서로 보여준다 */
export function Rail({ state, home, status, onOpen }: { state: AppState; home: string | null; status: (roomId: string) => { running: boolean; waiting: boolean }; onOpen: (projectId: string | null) => void }) {
  const projects = state.top.flatMap((id) => state.projects.filter((p) => p.id === id || p.groupId === id));
  return (
    <nav className="mini" aria-label="프로젝트">
      {[...projects, null].map((p) => {
        const all = state.rooms.filter((r) => r.projectId === (p?.id ?? null)).map((r) => status(r.id));
        const name = p?.name ?? '폴더 없는 대화';
        return <button key={p?.id ?? 'none'} type="button" title={name} aria-label={name} aria-current={home === (p?.id ?? null) ? 'page' : undefined} onClick={() => onOpen(p?.id ?? null)}><Badge name={p?.name} /><Dot running={all.some((s) => s.running)} waiting={all.some((s) => s.waiting)} /></button>;
      })}
    </nav>
  );
}

/** 그룹과 프로젝트 목록. 대화는 오른쪽 칸에 나온다 */
export function Nav({ state, naming, setNaming, alive, home, onOpen, onNew, onRemoved, attempt }: {
  state: AppState; naming: string | null; setNaming: (id: string | null) => void; alive: (r: RoomSummary) => ReactNode;
  /** 보고 있는 대화나 첫 화면의 프로젝트 */ home: string | null; /** 최근 대화를 열고, 없으면 새로 쓴다 */ onOpen: (projectId: string | null) => void; onNew: (projectId: string | null) => void; onRemoved: (projectId: string) => void; attempt: Attempt;
}) {
  const [menu, setMenu] = useState<{ project: Project; top: number; left: number } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const api = window.api;
  const root = useRef<HTMLElement>(null);
  // 자리를 옮기면 포커스가 풀려서 다시 잡아 준다
  const refocus = useRef<string | null>(null);
  useEffect(() => { if (refocus.current) root.current?.querySelector<HTMLElement>(`[data-id="${refocus.current}"]`)?.focus(); refocus.current = null; }, [state]);
  /** 위아래 키는 포커스를, Alt와 함께 누르면 순서를 옮긴다 */
  const onKeyDown = (e: KeyboardEvent) => {
    const from = e.target as HTMLElement;
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || !from.matches('.fold')) return;
    e.preventDefault();
    const step = e.key === 'ArrowDown' ? 1 : -1;
    if (!e.altKey) {
      const all = [...root.current!.querySelectorAll<HTMLElement>('.fold')];
      all[all.indexOf(from) + step]?.focus();
      return;
    }
    const id = from.dataset.id;
    if (!id) return;
    const groupId = state.projects.find((p) => p.id === id)?.groupId;
    const list = groupId ? state.projects.filter((p) => p.groupId === groupId).map((p) => p.id) : state.top;
    // 그룹의 끝에서 더 가면 그룹 밖으로 나온다
    const next = list[list.indexOf(id) + step] ?? groupId;
    if (!next) return;
    void attempt(async () => { refocus.current = id; await api.moveItem(id, next, step > 0); });
  };
  const move = (id: string, groupId: string | null) => attempt(() => api.setProject(id, { groupId }));
  /** 끌어온 것을 받는 자리. where가 놓일 위치를 정하고, 표시는 "id:before"처럼 남긴다 */
  type Place = 'before' | 'after' | 'into';
  const spot = (types: string[], id: string | null, where: (e: DragEvent) => Place) => ({
    onDragOver: (e: DragEvent) => { if (types.some((t) => e.dataTransfer.types.includes(t))) { e.preventDefault(); e.stopPropagation(); setOver(`${id}:${where(e)}`); } },
    onDrop: (e: DragEvent) => {
      const from = types.map((t) => e.dataTransfer.getData(t)).find(Boolean);
      if (!from) return;
      const at = where(e);
      setOver(null);
      e.preventDefault();
      e.stopPropagation();
      void (at === 'into' && id ? move(from, id) : attempt(() => api.moveItem(from, id, at === 'after')));
    },
  });
  const half = (e: DragEvent): Place => (below(e) ? 'after' : 'before');
  /** 프로젝트를 그룹 이름의 위쪽 끝이나 그룹의 맨 아래 틈에 놓으면 그룹 밖, 나머지는 안 */
  const aroundGroup = (e: DragEvent): Place => {
    if (e.dataTransfer.types.includes(DRAG_GROUP)) return half(e);
    const box = e.currentTarget.getBoundingClientRect();
    const head = e.currentTarget.querySelector('header')!.getBoundingClientRect();
    return e.clientY < head.top + head.height * 0.35 ? 'before' : e.clientY > box.bottom - 8 ? 'after' : 'into';
  };
  const line = (id: string) => (over?.startsWith(`${id}:`) ? over.slice(id.length + 1) : '');

  const section = (p: Project | null) => {
    const rooms = state.rooms.filter((r) => r.projectId === (p?.id ?? null));
    const name = p?.name ?? '폴더 없는 대화';
    return (
      <section key={p?.id ?? 'none'} className={p ? line(p.id) : ''} {...(p ? spot(p.groupId ? [DRAG] : [DRAG, DRAG_GROUP], p.id, half) : {})}>
        <header title={p ? `${p.path}\n끌거나 Alt+↑↓로 옮겨요` : name} draggable={!!p} onDragStart={(e) => { e.dataTransfer.setData(DRAG, p!.id); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => setOver(null)}
          onContextMenu={(e) => { if (p) { e.preventDefault(); setMenu({ project: p, top: e.clientY, left: e.clientX }); } }}>
          <Badge name={p?.name} />
          <button type="button" className="fold" data-id={p?.id} aria-label={name} aria-current={home === (p?.id ?? null) ? 'page' : undefined} onClick={() => onOpen(p?.id ?? null)}>
            <span>{p?.name ?? '대화'}</span>{rooms.length > 0 && <small>{rooms.length}</small>}{rooms.map(alive)}
          </button>
          {p && <Btn icon={Ellipsis} size={15} className="more" aria-haspopup="menu" label={`${name} 메뉴`} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ project: p, top: r.bottom + 4, left: r.left }); }} />}
          <Btn icon={Plus} size={15} label={`${name}에 새로 쓰기`} onClick={() => onNew(p?.id ?? null)} />
        </header>
      </section>
    );
  };

  return (
    <nav ref={root} onKeyDown={onKeyDown} aria-label="프로젝트와 대화" className={line('null') && 'end'} {...spot([DRAG, DRAG_GROUP], null, () => 'after')} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }}>
      {state.top.map((id) => {
        const g = state.groups.find((x) => x.id === id);
        if (!g) return section(state.projects.find((p) => p.id === id)!);
        const inside = state.projects.filter((p) => p.groupId === g.id);
        return (
          <div key={g.id} role="group" aria-label={g.name} className={`group ${line(g.id)}`} {...spot([DRAG, DRAG_GROUP], g.id, aroundGroup)}>
            <GroupHead group={g} count={inside.length} naming={naming === g.id} setNaming={setNaming} attempt={attempt} onDragEnd={() => setOver(null)}
              alive={g.collapsed && state.rooms.filter((r) => inside.some((p) => p.id === r.projectId)).map(alive)} />
            {!g.collapsed && inside.map(section)}
          </div>
        );
      })}
      {section(null)}
      {menu && <Menu {...menu} groups={state.groups} onClose={() => setMenu(null)} onMove={(id) => move(menu.project.id, id)}
        onNewGroup={() => attempt(async () => { setNaming((await api.addGroup(menu.project.id)).id); })}
        onRemove={() => attempt(async () => { await api.removeProject(menu.project.id); onRemoved(menu.project.id); })} />}
    </nav>
  );
}

function GroupHead({ group: g, count, naming, setNaming, alive, attempt, onDragEnd }: { group: Group; count: number; naming: boolean; setNaming: (id: string | null) => void; alive: ReactNode; attempt: Attempt; onDragEnd: () => void }) {
  const [sure, setSure] = useState(false);
  const cancel = useRef(false);
  const Arrow = g.collapsed ? ChevronRight : ChevronDown;
  if (naming) {
    return (
      <header className="group-head"><Layers size={14} aria-hidden /><input autoFocus maxLength={40} aria-label="그룹 이름" defaultValue={g.name} onFocus={(e) => { cancel.current = false; e.target.select(); }}
        onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === 'Escape') cancel.current = true; if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }}
        onBlur={(e) => { const name = e.target.value.trim(); setNaming(null); if (!cancel.current && name && name !== g.name) void attempt(() => window.api.setGroup(g.id, { name })); }} /></header>
    );
  }
  return (
    <header className="group-head" title={`${g.name}\n끌거나 Alt+↑↓로 옮겨요`} draggable onDragStart={(e) => { e.dataTransfer.setData(DRAG_GROUP, g.id); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={onDragEnd} onMouseLeave={() => setSure(false)}>
      <button type="button" className="fold" data-id={g.id} aria-expanded={!g.collapsed} aria-label={g.name} onClick={() => attempt(() => window.api.setGroup(g.id, { collapsed: !g.collapsed }))} onDoubleClick={() => setNaming(g.id)}>
        <Arrow size={14} aria-hidden /><span>{g.name}</span>{g.collapsed && <small>{count}</small>}{alive}
      </button>
      <Btn icon={PencilLine} size={13} className="more" label={`${g.name} 이름 바꾸기`} onClick={() => setNaming(g.id)} />
      <Btn icon={Ungroup} size={14} className={`more ${sure ? 'sure' : ''}`} label={sure ? '한 번 더 누르면 그룹 풀기' : `${g.name} 그룹 풀기`} hint="안에 있는 프로젝트는 남아요" onClick={() => (sure ? attempt(() => window.api.removeGroup(g.id)) : setSure(true))} />
    </header>
  );
}

function Menu({ project, top, left, groups, onClose, onMove, onNewGroup, onRemove }: { project: Project; top: number; left: number; groups: Group[]; onClose: () => void; onMove: (id: string | null) => void; onNewGroup: () => void; onRemove: () => void }) {
  const [sure, setSure] = useState(false);
  const [y, setY] = useState(top);
  const box = useRef<HTMLDivElement>(null);
  const from = useRef(document.activeElement as HTMLElement | null);
  useEffect(() => {
    const b = box.current!;
    // 창 아래로 넘치면 위로 올린다
    setY(Math.max(8, Math.min(top, window.innerHeight - b.offsetHeight - 8)));
    b.querySelector('button')?.focus();
    const away = (e: Event) => { if (!b.contains(e.target as Node)) onClose(); };
    document.addEventListener('pointerdown', away);
    window.addEventListener('blur', onClose);
    return () => { document.removeEventListener('pointerdown', away); window.removeEventListener('blur', onClose); };
  }, []);
  const item = (icon: ReactNode, text: string, fn: () => void, checked?: boolean) => (
    <button key={text + String(checked)} type="button" role={checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={checked} onClick={() => { onClose(); fn(); }}>{icon}<span className="grow">{text}</span>{checked && <Check size={14} aria-hidden />}</button>
  );
  return (
    <div ref={box} className="menu" role="menu" aria-label={project.name} style={{ top: y, left }} onKeyDown={(e) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); from.current?.focus(); }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const all = [...box.current!.querySelectorAll('button')];
      all[(all.indexOf(document.activeElement as HTMLButtonElement) + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
    }}>
      <div className="menu-groups">
        {groups.map((g) => <span key={g.id} role="none">{item(<Layers size={14} aria-hidden />, g.name, () => onMove(g.id), project.groupId === g.id)}</span>)}
        {project.groupId && item(<Ungroup size={14} aria-hidden />, '그룹에서 빼기', () => onMove(null))}
        {item(<Plus size={14} aria-hidden />, '새 그룹', onNewGroup)}
      </div>
      <hr />
      {sure ? item(<FolderMinus size={14} aria-hidden />, '한 번 더 누르면 빼요', onRemove)
        : <button type="button" role="menuitem" className="danger" title="폴더와 대화는 지우지 않아요. 같은 폴더를 다시 추가하면 대화도 돌아와요" onClick={() => setSure(true)}><FolderMinus size={14} aria-hidden /><span className="grow">목록에서 빼기</span></button>}
    </div>
  );
}
