import { randomUUID } from 'node:crypto';
import { spawn, type IPty } from '@lydell/node-pty';
import { bashPath } from '../core/tools';
import type { AppEvent, TerminalInfo } from '../core/types';

/** 사용자가 직접 쓰는 터미널. AI는 여기에 접근하지 못한다. */
export class Terminals {
  private all = new Map<string, { info: TerminalInfo; pty: IPty; early: string | null }>();
  constructor(private emit: (e: AppEvent) => void) {}

  /** 화면이 붙기 전에 나온 출력을 돌려주고, 그다음부터는 바로 보낸다 */
  ready(id: string): string {
    const t = this.all.get(id);
    const early = t?.early ?? '';
    if (t) t.early = null;
    return early;
  }

  open(projectId: string | null, cwd: string, shell: TerminalInfo['shell']): TerminalInfo {
    const [file, args] = shell === 'bash' ? [bashPath(), ['--login', '-i']] : ['pwsh.exe', ['-NoLogo']];
    const env = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && k !== 'ELECTRON_RUN_AS_NODE')) as Record<string, string>;
    const start = (f: string, a: string[]) => spawn(f, a, { name: 'xterm-256color', cols: 80, rows: 12, cwd, env });
    let pty: IPty;
    // PowerShell 7이 없는 PC에서는 기본 PowerShell을 쓴다
    try { pty = start(file, args); } catch (e) { if (shell === 'bash') throw e; pty = start('powershell.exe', args); }
    const info: TerminalInfo = { id: randomUUID(), projectId, shell };
    const entry = { info, pty, early: '' as string | null };
    this.all.set(info.id, entry);
    pty.onData((data) => { if (entry.early !== null) entry.early += data; else this.emit({ type: 'term', id: info.id, data }); });
    pty.onExit(() => { if (this.all.delete(info.id)) this.emit({ type: 'term-exit', id: info.id }); });
    return info;
  }
  has(projectId: string) { return [...this.all.values()].some((t) => t.info.projectId === projectId); }
  write(id: string, data: string) { this.all.get(id)?.pty.write(data); }
  resize(id: string, cols: number, rows: number) {
    if (cols > 1 && rows > 0 && cols < 1000 && rows < 1000) this.all.get(id)?.pty.resize(Math.floor(cols), Math.floor(rows));
  }
  close(id: string) { const t = this.all.get(id); this.all.delete(id); t?.pty.kill(); }
  closeAll() { for (const id of [...this.all.keys()]) { try { this.close(id); } catch { /* 이미 끝난 셸 */ } } }
}
