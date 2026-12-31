import { MessagesSquare, Plus, Search, Trash2, X } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import type { RoomSummary } from '../core/types';
import { Btn, Mark } from './Btn';

const DAY = 86_400_000;
/** 이보다 많으면 찾기 칸을 보여준다 */
const MANY = 6;

/** 날짜로 묶는다. 자정이 기준이다 */
export function byDay(rooms: RoomSummary[], now = new Date()): [label: string, rooms: RoomSummary[]][] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const steps: [string, number][] = [['오늘', today], ['어제', today - DAY], ['지난 7일', today - 6 * DAY], ['그 이전', -Infinity]];
  return steps.map(([label, from], i): [string, RoomSummary[]] => [label, rooms.filter((r) => r.updatedAt >= from && (!i || r.updatedAt < steps[i - 1][1]))]).filter(([, list]) => list.length);
}
const when = (at: number, label: string) => new Date(at).toLocaleString('ko-KR', label === '오늘' || label === '어제' ? { hour: 'numeric', minute: '2-digit' } : { month: 'numeric', day: 'numeric' });

export const Dot = ({ running, waiting }: { running: boolean; waiting: boolean }) => (running || waiting) && <i className={waiting ? 'dot ask' : 'dot'} title={waiting ? '답을 기다려요' : '회의 중'} />;

/** 고른 프로젝트의 대화 목록 */
export function Sessions({ name, rooms, active, status, onOpen, onNew, onDelete }: {
  name: string; rooms: RoomSummary[]; active?: string; status: (id: string) => { running: boolean; waiting: boolean };
  onOpen: (id: string) => void; onNew: () => void; onDelete: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const word = query.trim().toLowerCase();
  const found = rooms.filter((r) => r.title.toLowerCase().includes(word));
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('input, .room-open')];
    const at = all.indexOf(e.target as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    all[at + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
  };
  return (
    <div className="sessions" onKeyDown={onKeyDown}>
      <header><strong className="grow" title={name}>{name}</strong>{rooms.length > 0 && <small>{rooms.length}</small>}<Btn icon={Plus} size={16} label={`${name}에 새로 쓰기`} onClick={onNew} /></header>
      {rooms.length > MANY && <label className="find"><Search size={14} aria-hidden /><input aria-label="대화 찾기" placeholder="대화 찾기" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }} /></label>}
      {!rooms.length && <div className="blank"><Mark icon={MessagesSquare} size={34} label="아직 대화가 없어요" /></div>}
      {rooms.length > 0 && !found.length && <small>찾는 대화가 없어요</small>}
      {byDay(found).map(([label, list]) => (
        <section key={label} aria-label={label}>
          <h3>{label}</h3>
          {list.map((r) => <Item key={r.id} room={r} time={when(r.updatedAt, label)} active={r.id === active} {...status(r.id)} onOpen={() => onOpen(r.id)} onDelete={() => onDelete(r.id)} />)}
        </section>
      ))}
    </div>
  );
}

function Item({ room, time, active, running, waiting, onOpen, onDelete }: { room: RoomSummary; time: string; active: boolean; running: boolean; waiting: boolean; onOpen: () => void; onDelete: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <div className={`room ${active ? 'active' : ''}`} onMouseLeave={() => setSure(false)}>
      <button className="room-open" title={room.title} aria-current={active ? 'page' : undefined} onClick={onOpen}><Dot running={running} waiting={waiting} /><span>{room.title}</span><time>{time}</time></button>
      {!running && <Btn icon={sure ? Trash2 : X} size={14} className={`room-del ${sure ? 'sure' : ''}`} label={sure ? '한 번 더 누르면 삭제' : '대화 삭제'} onClick={() => (sure ? onDelete() : setSure(true))} />}
    </div>
  );
}
