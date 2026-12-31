import { Check, ChevronDown, ChevronRight, Ellipsis, Folder, FolderMinus, FolderOpen, Layers, MessagesSquare, PencilLine, Plus, Ungroup } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { AppState, Group, Project, RoomSummary } from '../core/types';
import { Btn } from './Btn';

type Attempt = (fn: () => Promise<unknown>) => Promise<boolean>;
const DRAG = 'application/x-ai-meeting-project';
const DRAG_GROUP = 'application/x-ai-meeting-group';
/** 마우스가 아래쪽 절반에 있으면 뒤에 놓는다 */
const below = (e: DragEvent) => { const r = e.currentTarget.getBoundingClientRect(); return e.clientY > r.top + r.height / 2; };

/** 그룹, 프로젝트, 대화방 목록 */
export function Nav({ state, naming, setNaming, alive, renderRoom, onNew, onRemoved, attempt }: {
  state: AppState; naming: string | null; setNaming: (id: string | null) => void; alive: (r: RoomSummary) => ReactNode;
  renderRoom: (r: RoomSummary) => ReactNode; onNew: (projectId: string | null) => void; onRemoved: (projectId: string) => void; attempt: Attempt;
}) {
  const [menu, setMenu] = useState<{ project: Project; top: number; left: number } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const api = window.api;
  const root = useRef<HTMLElement>(null);
  // 자리를 옮기면 포커스가 풀려서 다시 잡아 준다
  const refocus = useRef<string | null>(null);
  useEffect(() => { if (refocus.current) root.current?.querySelector<HTMLElement>(`[data-id="${refocus.current}"]`)?.focus(); refocus.current = null; }, [state.projects, state.groups]);
  /** 위아래 키는 포커스를, Alt와 함께 누르면 순서를 옮긴다 */
  const onKeyDown = (e: KeyboardEvent) => {
    const from = e.target as HTMLElement;
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || !from.matches('.fold, .room-open')) return;
    e.preventDefault();
    const step = e.key === 'ArrowDown' ? 1 : -1;
    if (!e.altKey) {
      const all = [...root.current!.querySelectorAll<HTMLElement>('.fold, .room-open')];
      all[all.indexOf(from) + step]?.focus();
      return;
    }
    const id = from.dataset.id;
    const project = state.projects.find((p) => p.id === id);
    const list = project ? state.projects.filter((p) => p.groupId === project.groupId) : state.groups;
    const at = list.findIndex((x) => x.id === id);
    const next = list[at + step];
    if (!id || at < 0 || !next) return;
    void attempt(async () => { refocus.current = id; await (project ? api.moveProject : api.moveGroup)(id, next.id, step > 0); });
  };
  const move = (id: string, groupId: string | null) => attempt(() => api.setProject(id, { groupId }));
  /** 끌어온 프로젝트를 받는 자리. 빈 문자열은 그룹 없음 */
  const drop = (groupId: string) => ({
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); e.stopPropagation(); setOver(groupId); } },
    onDrop: (e: DragEvent) => { const id = e.dataTransfer.getData(DRAG); setOver(null); if (id) { e.preventDefault(); e.stopPropagation(); void move(id, groupId || null); } },
  });

  /** 다른 항목의 앞뒤에 놓는 자리 */
  const spot = (type: string, id: string, put: (dragged: string, target: string, after: boolean) => Promise<void>) => ({
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes(type)) { e.preventDefault(); e.stopPropagation(); setOver(`${id}:${below(e) ? 'after' : 'before'}`); } },
    onDrop: (e: DragEvent) => { const from = e.dataTransfer.getData(type); if (!from) return; const after = below(e); setOver(null); e.preventDefault(); e.stopPropagation(); void attempt(() => put(from, id, after)); },
  });
  const line = (id: string) => (over === `${id}:before` ? 'before' : over === `${id}:after` ? 'after' : '');

  const section = (p: Project | null) => {
    const rooms = state.rooms.filter((r) => r.projectId === (p?.id ?? null));
    const closed = p ? !!p.collapsed : state.looseCollapsed;
    const name = p?.name ?? '폴더 없는 대화';
    const Icon = !p ? MessagesSquare : closed ? Folder : FolderOpen;
    return (
      <section key={p?.id ?? 'none'} className={p ? line(p.id) : ''} {...(p ? spot(DRAG, p.id, api.moveProject) : {})}>
        <header title={p ? `${p.path}\n끌거나 Alt+↑↓로 옮겨요` : name} draggable={!!p} onDragStart={(e) => { e.dataTransfer.setData(DRAG, p!.id); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => setOver(null)}
          onContextMenu={(e) => { if (p) { e.preventDefault(); setMenu({ project: p, top: e.clientY, left: e.clientX }); } }}>
          <button type="button" className="fold" data-id={p?.id} aria-expanded={!closed} aria-label={name} onClick={() => attempt(() => (p ? api.setProject(p.id, { collapsed: !closed }) : api.setPrefs({ looseCollapsed: !closed })))}>
            <Icon size={14} aria-hidden /><span>{p?.name}</span>{closed && rooms.length > 0 && <small>{rooms.length}</small>}{closed && rooms.map(alive)}
          </button>
          {p && <Btn icon={Ellipsis} size={15} className="more" aria-haspopup="menu" label={`${name} 메뉴`} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ project: p, top: r.bottom + 4, left: r.left }); }} />}
          <Btn icon={Plus} size={15} label={`${name}에 새로 쓰기`} onClick={() => onNew(p?.id ?? null)} />
        </header>
        {!closed && rooms.map(renderRoom)}
      </section>
    );
  };

  return (
    <nav ref={root} onKeyDown={onKeyDown} aria-label="프로젝트와 대화" className={over === '' ? 'over' : ''} {...drop('')} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }}>
      {state.groups.map((g) => {
        const inside = state.projects.filter((p) => p.groupId === g.id);
        const into = drop(g.id);
        const beside = spot(DRAG_GROUP, g.id, api.moveGroup);
        return (
          <div key={g.id} role="group" aria-label={g.name} className={`group ${over === g.id ? 'over' : line(g.id)}`}
            onDragOver={(e) => { into.onDragOver(e); beside.onDragOver(e); }} onDrop={(e) => { into.onDrop(e); beside.onDrop(e); }}>
            <GroupHead group={g} count={inside.length} naming={naming === g.id} setNaming={setNaming} attempt={attempt} onDragEnd={() => setOver(null)}
              alive={g.collapsed && state.rooms.filter((r) => inside.some((p) => p.id === r.projectId)).map(alive)} />
            {!g.collapsed && inside.map(section)}
          </div>
        );
      })}
      {state.projects.filter((p) => !p.groupId).map(section)}
      {section(null)}
      {menu && <Menu {...menu} groups={state.groups} onClose={() => setMenu(null)} onMove={(id) => move(menu.project.id, id)}
        onNewGroup={() => attempt(async () => { const g = await api.addGroup(); await api.setProject(menu.project.id, { groupId: g.id }); setNaming(g.id); })}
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
