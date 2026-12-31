import { randomUUID } from 'node:crypto';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BrowserWindow, ipcMain, net, protocol } from 'electron';
import { downloadVoice, voiceReady, VOICE_MODEL, VOICE_SIZE } from '../core/voiceModel';
import type { AppEvent, VoiceStatus } from '../core/types';

const IDLE = 5 * 60_000;

/** 받아쓰기. 숨은 창에서 이 PC의 그래픽카드로 돌리고, 목소리는 밖으로 보내지 않는다 */
export class Voice {
  private win: BrowserWindow | null = null;
  private jobs = new Map<string, { ok: (t: string) => void; no: (e: Error) => void }>();
  private getting: Promise<void> | null = null;
  private progress: number | null = null;
  private idle?: NodeJS.Timeout;
  private readonly dir: string;

  constructor(root: string, private emit: (e: AppEvent) => void) {
    const models = join(root, 'models');
    this.dir = join(models, VOICE_MODEL);
    const pages = join(import.meta.dirname, '../renderer');
    protocol.handle('voice', (req) => {
      const path = decodeURIComponent(new URL(req.url).pathname).slice(1);
      const [base, rest] = path.startsWith('models/') ? [models, path.slice(7)] : [pages, path];
      const file = resolve(base, rest);
      return file.startsWith(base + sep) ? net.fetch(pathToFileURL(file).href) : new Response(null, { status: 403 });
    });
    ipcMain.on('voice:done', (e, id: string, r: { text?: string; error?: string }) => {
      if (e.sender !== this.win?.webContents) return;
      const job = this.jobs.get(id);
      this.jobs.delete(id);
      if (r.error === undefined) job?.ok(r.text ?? ''); else job?.no(new Error(r.error));
      this.rest();
    });
  }

  status(): VoiceStatus { return { ready: voiceReady(this.dir), size: VOICE_SIZE, progress: this.progress }; }

  download(): Promise<void> {
    let last = 0;
    this.getting ??= downloadVoice(this.dir, (p) => {
      this.progress = p;
      if (Date.now() - last < 200) return;
      last = Date.now();
      this.emit({ type: 'voice', status: { ready: false, size: VOICE_SIZE, progress: p } });
    }).finally(() => { this.getting = null; this.progress = null; this.emit({ type: 'voice', status: this.status() }); });
    return this.getting;
  }

  /** 말하는 동안 모델을 미리 올려 둔다 */
  warm() { if (voiceReady(this.dir)) void this.run(null).catch(() => {}); }

  transcribe(sound: Float32Array): Promise<string> {
    if (!voiceReady(this.dir)) throw new Error('받아쓰기 모델을 먼저 내려받아 주세요');
    if (!(sound instanceof Float32Array) || sound.length > 16_000 * 60 * 6) throw new Error('녹음이 너무 길어요');
    return this.run(sound);
  }

  private async run(sound: Float32Array | null): Promise<string> {
    clearTimeout(this.idle);
    const win = await this.open();
    const id = randomUUID();
    return new Promise((ok, no) => { this.jobs.set(id, { ok, no }); win.webContents.send('voice:job', id, sound); });
  }

  private opening: Promise<BrowserWindow> | null = null;
  private open(): Promise<BrowserWindow> {
    this.opening ??= (async () => {
      const win = new BrowserWindow({ show: false, webPreferences: { preload: join(import.meta.dirname, '../preload/voice.cjs'), contextIsolation: true, sandbox: true, backgroundThrottling: false } });
      this.win = win;
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.on('will-navigate', (e) => e.preventDefault());
      win.webContents.on('render-process-gone', () => this.close());
      try { await win.loadURL('voice://app/voice.html'); } catch (e) { this.close(); throw e; }
      return win;
    })();
    return this.opening;
  }

  /** 한동안 안 쓰면 그래픽 메모리를 비운다 */
  private rest() { clearTimeout(this.idle); if (!this.jobs.size) this.idle = setTimeout(() => this.close(), IDLE); }

  close() {
    clearTimeout(this.idle);
    const win = this.win;
    this.win = null;
    this.opening = null;
    for (const j of this.jobs.values()) j.no(new Error('받아쓰기가 중단됐어요'));
    this.jobs.clear();
    if (win && !win.isDestroyed()) win.destroy();
  }
}
