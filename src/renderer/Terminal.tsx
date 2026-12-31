import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XTerm } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { ChevronDown, SquareTerminal, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Btn } from './Btn';
import type { TerminalInfo } from '../core/types';

/** 방을 옮겨도 터미널은 살아 있고, 지금 프로젝트의 것만 보여준다. */
export function Terminals({ projectId, visible, onClose, attempt }: { projectId: string | null; visible: boolean; onClose: () => void; attempt: (fn: () => Promise<unknown>) => Promise<boolean> }) {
  const [all, setAll] = useState<TerminalInfo[]>([]);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const key = projectId ?? 'none';
  const mine = all.filter((t) => t.projectId === projectId);
  const active = mine.find((t) => t.id === picked[key])?.id ?? mine.at(-1)?.id;
  const open = (shell: TerminalInfo['shell']) => attempt(async () => {
    const t = await window.api.term.open(projectId, shell);
    setAll((x) => [...x, t]);
    setPicked((p) => ({ ...p, [key]: t.id }));
  });
  useEffect(() => window.api.onEvent((e) => { if (e.type === 'term-exit') setAll((x) => x.filter((t) => t.id !== e.id)); }), []);
  const opening = useRef(false);
  useEffect(() => {
    if (!visible || mine.length || opening.current) return;
    opening.current = true;
    void open('pwsh').finally(() => { opening.current = false; });
  }, [visible, key]);
  return (
    <section className="terminal" hidden={!visible} aria-label="터미널">
      <header>
        {mine.map((t, i) => (
          <span key={t.id} className={`term-tab ${t.id === active ? 'on' : ''}`}>
            <button onClick={() => setPicked((p) => ({ ...p, [key]: t.id }))}><SquareTerminal size={13} aria-hidden /> {t.shell === 'bash' ? '$' : '>_'} {i + 1}</button>
            <Btn icon={X} size={13} label="터미널 끝내기" onClick={() => { setAll((x) => x.filter((y) => y.id !== t.id)); void window.api.term.close(t.id); }} />
          </span>
        ))}
        <button aria-label="+ PowerShell" title="PowerShell 열기" onClick={() => open('pwsh')}>+ &gt;_</button>
        <button aria-label="+ Bash" title="Bash 열기" onClick={() => open('bash')}>+ $</button>
        <span className="grow" />
        <Btn icon={ChevronDown} size={16} label="접기" onClick={onClose} />
      </header>
      {all.map((t) => <Screen key={t.id} id={t.id} shown={visible && t.id === active} />)}
    </section>
  );
}

function Screen({ id, shown }: { id: string; shown: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm | null>(null);
  const fit = useRef<FitAddon | null>(null);
  useEffect(() => {
    const t = new XTerm({ fontFamily: "Consolas, 'Malgun Gothic', monospace", fontSize: 13, scrollback: 5000, theme: { background: '#15171c', foreground: '#e8eaef' } });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(box.current!);
    t.onData((d) => void window.api.term.write(id, d));
    t.onResize(({ cols, rows }) => void window.api.term.resize(id, cols, rows));
    // 선택한 글자가 있을 때 Ctrl+C는 복사, 없으면 중단 신호. Ctrl+V는 브라우저 붙여넣기에 맡긴다
    t.attachCustomKeyEventHandler((e) => {
      if (e.type === 'keydown' && e.ctrlKey && !e.shiftKey && e.code === 'KeyC' && t.hasSelection()) { void navigator.clipboard.writeText(t.getSelection()); t.clearSelection(); return false; }
      return !(e.ctrlKey && e.code === 'KeyV');
    });
    term.current = t;
    fit.current = f;
    const off = window.api.onEvent((e) => { if (e.type === 'term' && e.id === id) t.write(e.data); });
    void window.api.term.ready(id).then((d) => { if (d) t.write(d); });
    const watch = new ResizeObserver(() => { if (box.current?.offsetParent) f.fit(); });
    watch.observe(box.current!);
    return () => { off(); watch.disconnect(); t.dispose(); };
  }, [id]);
  useEffect(() => { if (shown) { fit.current?.fit(); term.current?.focus(); } }, [shown]);
  return <div className="screen" ref={box} hidden={!shown} />;
}
