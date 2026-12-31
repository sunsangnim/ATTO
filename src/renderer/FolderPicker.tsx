import { Check, ChevronDown, Folder, Layers, MessagesSquare, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AppState, Project } from '../core/types';

/** 회의할 폴더를 고르는 창. 마우스를 올리면 열리고, 누르면 열린 채로 둔다 */
export function FolderPicker({ state, value, onChange }: { state: AppState; value: string | null; onChange: (id: string | null) => void }) {
  const [open, setOpen] = useState<'hover' | 'pinned' | null>(null);
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const later = (fn: () => void, ms: number) => { clearTimeout(timer.current); timer.current = setTimeout(fn, ms); };
  const close = () => { clearTimeout(timer.current); setOpen(null); setQuery(''); };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) close(); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  // 마우스만 올렸을 때는 쓰던 글의 커서를 빼앗지 않는다
  useEffect(() => { if (open === 'pinned') search.current?.focus(); }, [open]);
  useEffect(() => { if (open) box.current?.querySelector('.models [aria-pressed=true]')?.scrollIntoView({ block: 'nearest' }); }, [!open]);

  const current = state.projects.find((p) => p.id === value);
  const word = query.trim().toLowerCase();
  const hit = (p: Project) => p.name.toLowerCase().includes(word);
  const pick = (id: string | null) => { onChange(id); close(); };
  const row = (p: Project) => (
    <button key={p.id} type="button" title={p.path} aria-pressed={p.id === value} onClick={() => pick(p.id)}><Folder size={15} aria-hidden /><span className="grow">{p.name}</span>{p.id === value && <Check size={16} aria-hidden />}</button>
  );
  // 왼쪽 목록과 같은 순서로 보여준다
  const rows = state.top.map((id) => {
    const g = state.groups.find((x) => x.id === id);
    if (!g) return state.projects.filter((p) => p.id === id && hit(p)).map(row);
    const inside = state.projects.filter((p) => p.groupId === id && (hit(p) || g.name.toLowerCase().includes(word)));
    return inside.length ? <div key={id} role="group" aria-label={g.name} className="in-group"><small><Layers size={13} aria-hidden />{g.name}</small>{inside.map(row)}</div> : [];
  });
  const none = rows.every((r) => Array.isArray(r) && !r.length);

  return (
    <div className="picker folder-picker" ref={box} onPointerEnter={(e) => { if (e.pointerType === 'mouse') later(() => setOpen((o) => o ?? 'hover'), 120); }}
      onPointerLeave={() => later(() => { setOpen((o) => (o === 'hover' ? null : o)); }, 250)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) { e.stopPropagation(); close(); button.current?.focus(); }
        if (!open || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
        const all = [...box.current!.querySelectorAll<HTMLElement>('.models button')];
        e.preventDefault();
        all[Math.max(0, Math.min(all.length - 1, all.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
      }}>
      <button ref={button} type="button" className="ib pick" aria-haspopup="dialog" aria-expanded={!!open} aria-label={`회의할 폴더: ${current?.name ?? '없음'}`} title={open ? undefined : current?.path ?? '회의할 폴더'}
        onClick={() => { clearTimeout(timer.current); if (open === 'pinned') close(); else setOpen('pinned'); }}>
        <Folder size={16} aria-hidden />{current && <span className="name">{current.name}</span>}<ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <div className="pop" role="dialog" aria-label="회의할 폴더 고르기">
          <header><Search size={15} aria-hidden /><input ref={search} aria-label="폴더 검색" placeholder="폴더 검색" value={query} onFocus={() => setOpen('pinned')} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key !== 'Enter' || e.nativeEvent.isComposing) return; e.preventDefault(); if (word) box.current!.querySelector<HTMLElement>('.models button')?.click(); }} /></header>
          <div className="models">
            {!word && <button type="button" aria-pressed={!current} onClick={() => pick(null)}><MessagesSquare size={15} aria-hidden /><span className="grow">폴더 없음</span>{!current && <Check size={16} aria-hidden />}</button>}
            {rows}
            {word && none && <small>폴더가 없어요</small>}
          </div>
        </div>
      )}
    </div>
  );
}
