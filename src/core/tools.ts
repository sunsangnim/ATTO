import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ToolLink } from './agents';
import type { BrowserSession } from './browser';
import { writesByApp, type AgentId, type Answer, type Request, type SshServer } from './types';

export type Gate = (r: Omit<Request, 'id'>, signal?: AbortSignal) => Promise<Answer>;
export interface ToolOptions {
  roomId: string;
  agent: AgentId;
  cwd: string;
  /** 작업 중일 때만 파일 도구와 질문 도구를 준다 */
  work: boolean;
  /** 파일을 앱 도구로만 고치고, 고칠 때마다 gate를 거친다 */
  askEdits?: boolean;
  servers: SshServer[];
  /** PC 명령과 SSH를 요청할 수 있는지 */
  commands: boolean;
  browser?: BrowserSession;
  /** 캡처를 단톡방에 올린다 */
  share?: (png: Buffer, caption: string) => void;
  gate: Gate;
  signal: AbortSignal;
  /** 브리지 스크립트와 설정을 둘 폴더 */
  dir: string;
  /** 브리지를 실행할 node */
  runtime: { command: string; env: Record<string, string> };
}

const MAX_OUTPUT = 30_000;
const BRIDGE = `const s=require('net').connect(process.argv[2]);process.stdin.pipe(s);s.pipe(process.stdout);s.on('close',()=>process.exit(0));s.on('error',()=>process.exit(1));`;

export const cut = (s: string) => (s.length > MAX_OUTPUT ? `${s.slice(0, MAX_OUTPUT / 2)}\n…(중간 생략)…\n${s.slice(-MAX_OUTPUT / 2)}` : s);

/** 글자만 보고 폴더 안인지 가린다. 네트워크 경로(\\서버)는 있는지 확인만 해도 그 서버에 접속하므로 파일을 건드리기 전에 부른다 */
export const within = (root: string, path: string) => { const rel = relative(root, path); return !isAbsolute(rel) && rel.split(sep)[0] !== '..'; };

/** 작업 폴더 안의 경로만 돌려준다. 링크로 바깥을 가리키는 경로와 .git은 거부한다.
 * 윈도우의 짧은 이름(GIT~1), 끝의 점과 공백, 스트림(:)으로 .git을 돌려 쓰는 것도 막는다.
 */
const GIT_ALIAS = /^(\.git|git~\d+)$/i;
export const sneaky = (rel: string) => rel.split(sep).some((p) => p.includes(':') || (/[. ]$/.test(p) && p !== '.' && p !== '..') || GIT_ALIAS.test(p));
export function inside(root: string, path: string): string {
  const base = realpathSync.native(root);
  const target = resolve(base, path);
  if (!within(base, target)) throw new Error('작업 폴더 밖이거나 고칠 수 없는 경로예요');
  let real = target;
  const rest: string[] = [];
  while (!existsSync(real)) { rest.unshift(real.slice(dirname(real).length).replace(/^[\\/]/, '')); real = dirname(real); }
  const rel = relative(base, join(realpathSync.native(real), ...rest));
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel) || sneaky(rel)) throw new Error('작업 폴더 밖이거나 고칠 수 없는 경로예요');
  return join(base, rel);
}

export function bashPath(): string {
  const found = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs')]
    .flatMap((p) => (p ? [join(p, 'Git/bin/bash.exe')] : [])).find((p) => existsSync(p));
  if (!found) throw new Error('Git Bash를 찾지 못했어요');
  return found;
}

export function sshArgs(s: SshServer, command: string, firstTime = false): string[] {
  if (!/^[\w.-]+@[\w.-]+$/.test(s.target) || s.target.startsWith('-')) throw new Error('서버 주소는 사용자@주소 형식이어야 해요');
  return ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', '-o', `StrictHostKeyChecking=${firstTime ? 'accept-new' : 'yes'}`,
    '-p', String(s.port || 22), ...(s.keyPath ? ['-i', s.keyPath] : []), s.target, command];
}

export async function sshRun(s: SshServer, command: string, firstTime = false, signal?: AbortSignal) {
  return shell('C:/Windows/System32/OpenSSH/ssh.exe', sshArgs(s, command, firstTime), process.cwd(), signal);
}

function shell(file: string, args: string[], cwd: string, signal?: AbortSignal): Promise<{ code: number | null; text: string }> {
  return new Promise((ok, fail) => {
    // git이 저장소 설정의 fsmonitor나, 읽기만 할 때의 훅을 실행하지 않게 한다
    const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false' };
    const child = spawn(file, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    let note = '';
    const stop = (why: string) => { note = `\n(${why})`; if (child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }); };
    const abort = () => stop('중단했어요');
    const timer = setTimeout(() => stop('10분이 지나 끝냈어요'), 600_000);
    signal?.addEventListener('abort', abort);
    const add = (d: string) => { text += d; if (text.length > 2_000_000) text = text.slice(-1_000_000); };
    child.stdout.setEncoding('utf8').on('data', add);
    child.stderr.setEncoding('utf8').on('data', add);
    const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); };
    child.on('error', (e) => { done(); fail(e); });
    child.on('close', (code) => { done(); ok({ code, text: cut(text) + note }); });
  });
}

export const str = (description: string) => ({ type: 'string', description });
export const schema = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties) });

export function definitions(o: ToolOptions) {
  return [
    ...(o.commands ? [{ name: 'run_command', description: 'PC의 Git Bash에서 명령을 실행한다. 사용자가 단톡방에서 승인해야 실행된다. 꼭 필요한 명령만 요청하고, 거부되면 같은 일을 다른 명령으로 다시 시도하지 않는다.', inputSchema: schema({ command: str('실행할 bash 명령') }) }] : []),
    ...(o.commands && o.servers.length ? [{ name: 'ssh', description: `등록된 서버에서 명령을 실행한다. 사용자 승인이 필요하다. 서버: ${o.servers.map((s) => s.name).join(', ')}`, inputSchema: schema({ server: { type: 'string', enum: o.servers.map((s) => s.name) }, command: str('서버에서 실행할 명령') }) }] : []),
    ...(o.work ? [{ name: 'ask_user', description: '사용자의 결정이 있어야 진행할 수 있을 때 단톡방에 묻고 답을 기다린다.', inputSchema: schema({ question: str('질문') }) }] : []),
    ...(o.askEdits || (o.work && writesByApp(o.agent)) ? [
      { name: 'write_file', description: '작업 폴더 안에 파일을 만들거나 전체 내용을 바꾼다.', inputSchema: schema({ path: str('작업 폴더 기준 상대 경로'), content: str('파일 전체 내용') }) },
      { name: 'edit_file', description: '작업 폴더 안 파일의 일부를 바꾼다. old_text는 파일에 정확히 한 번 나와야 한다.', inputSchema: schema({ path: str('작업 폴더 기준 상대 경로'), old_text: str('바꿀 원문'), new_text: str('새 내용') }) },
      { name: 'delete_file', description: '작업 폴더 안의 파일 하나를 지운다.', inputSchema: schema({ path: str('작업 폴더 기준 상대 경로') }) },
    ] : []),
    ...(o.browser ? [
      { name: 'browser_open', description: '크롬에서 웹 주소를 열고 화면 내용을 돌려준다. 새 사이트는 사용자 승인이 필요하다. 개발 서버(http://localhost:포트)도 된다.', inputSchema: schema({ url: str('http 또는 https 주소') }) },
      { name: 'browser_read', description: '지금 열린 화면의 내용과 콘솔 오류를 다시 읽는다. 요소마다 ref가 붙는다.', inputSchema: schema({}) },
      { name: 'browser_click', description: 'ref로 요소를 누른다. 결제, 전송, 삭제처럼 되돌리기 어려운 버튼은 누르지 않는다.', inputSchema: schema({ ref: str('화면 내용에 나온 ref') }) },
      { name: 'browser_type', description: 'ref의 입력 칸을 글자로 채운다. 비밀번호 칸에는 쓸 수 없다.', inputSchema: schema({ ref: str('화면 내용에 나온 ref'), text: str('입력할 글자'), submit: { type: 'boolean', description: '입력한 뒤 Enter를 누를지' } }) },
      { name: 'browser_screenshot', description: '지금 화면을 캡처해서 보고, 단톡방에도 올린다.', inputSchema: schema({ caption: str('캡처 설명 한 문장') }) },
    ] : []),
  ];
}

export async function callTool(o: ToolOptions, name: string, a: Record<string, any>): Promise<string | { text: string; png: Buffer }> {
  if (!definitions(o).some((d) => d.name === name)) throw new Error('없는 도구예요');
  const ask = async (kind: Request['kind'], text: string, where: string) => {
    const answer = await o.gate({ roomId: o.roomId, agent: o.agent, kind, text, where }, o.signal);
    if (!answer.allow) throw new Error(`사용자가 거부했어요.${answer.text ? ` 이유: ${answer.text}` : ''} 우회하지 말고 다른 일을 하거나 마무리해.`);
    return answer.text ?? '';
  };
  const edits = async (text: string) => { if (o.askEdits) await ask('edit', text, String(a.path)); };
  const command = String(a.command ?? '');
  switch (name) {
    case 'run_command': {
      if (!command.trim()) throw new Error('명령이 비어 있어요');
      await ask('command', command, o.cwd);
      const r = await shell(bashPath(), ['-lc', command], o.cwd, o.signal);
      return `exit ${r.code}\n${r.text}`;
    }
    case 'ssh': {
      const server = o.servers.find((s) => s.name === a.server);
      if (!server) throw new Error('등록되지 않은 서버예요');
      if (!command.trim()) throw new Error('명령이 비어 있어요');
      await ask('ssh', command, `${server.name} (${server.target})`);
      const r = await sshRun(server, command, false, o.signal);
      return `exit ${r.code}\n${r.text}`;
    }
    case 'browser_open': return cut(await o.browser!.open(String(a.url ?? '')));
    case 'browser_read': return cut(await o.browser!.read());
    case 'browser_click': return cut(await o.browser!.click(String(a.ref ?? '')));
    case 'browser_type': return cut(await o.browser!.type(String(a.ref ?? ''), String(a.text ?? ''), a.submit === true));
    case 'browser_screenshot': {
      const shot = await o.browser!.screenshot();
      o.share?.(shot.data, `${String(a.caption ?? '').slice(0, 300)}\n${shot.url}`.trim());
      return { text: `단톡방에 올렸어요. ${shot.url}`, png: shot.data };
    }
    case 'ask_user': return ask('question', String(a.question ?? ''), '');
    case 'write_file': {
      const path = inside(o.cwd, String(a.path));
      await edits(`${existsSync(path) ? '파일 전체 바꾸기' : '새 파일'}\n${String(a.content ?? '')}`);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, String(a.content ?? ''));
      return '저장했어요';
    }
    case 'edit_file': {
      const path = inside(o.cwd, String(a.path));
      await edits(`[지울 내용]\n${String(a.old_text ?? '')}\n\n[넣을 내용]\n${String(a.new_text ?? '')}`);
      const raw = readFileSync(path, 'utf8');
      const crlf = raw.includes('\r\n');
      const body = raw.replaceAll('\r\n', '\n');
      const old = String(a.old_text ?? '').replaceAll('\r\n', '\n');
      const count = old ? body.split(old).length - 1 : 0;
      if (count !== 1) throw new Error(`old_text가 ${count}번 나와요. 정확히 한 번 나오게 해 주세요`);
      const next = body.replace(old, () => String(a.new_text ?? '').replaceAll('\r\n', '\n'));
      writeFileSync(path, crlf ? next.replaceAll('\n', '\r\n') : next);
      return '고쳤어요';
    }
    default: {
      const path = inside(o.cwd, String(a.path));
      await edits('파일 삭제');
      rmSync(path);
      return '지웠어요';
    }
  }
}

/** AI 한 번 호출에 도구 서버 하나를 연다. 파이프 이름이 무작위라 다른 호출과 섞이지 않는다. */
export async function openTools(o: ToolOptions): Promise<{ link: ToolLink; close: () => void }> {
  const key = randomUUID();
  const pipe = process.platform === 'win32' ? `\\\\.\\pipe\\ai-meeting-${key}` : join(o.dir, `${key}.sock`);
  const host = join(o.dir, key);
  mkdirSync(host, { recursive: true });
  const bridge = join(host, 'bridge.cjs');
  writeFileSync(bridge, BRIDGE);
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket)).on('error', () => {});
    const send = (m: object) => { if (socket.writable) socket.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n'); };
    let buffer = '';
    socket.setEncoding('utf8').on('data', (d) => {
      buffer += d;
      for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
        const line = buffer.slice(0, i).trim();
        buffer = buffer.slice(i + 1);
        if (!line) continue;
        let m: any;
        try { m = JSON.parse(line); } catch { continue; }
        if (m.id === undefined) continue;
        if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'room', version: '1' } } });
        else if (m.method === 'ping') send({ id: m.id, result: {} });
        else if (m.method === 'tools/list') send({ id: m.id, result: { tools: definitions(o) } });
        else if (m.method === 'tools/call') {
          callTool(o, m.params?.name, m.params?.arguments ?? {}).then(
            (r) => send({ id: m.id, result: { content: typeof r === 'string' ? [{ type: 'text', text: r }] : [{ type: 'text', text: r.text }, { type: 'image', data: r.png.toString('base64'), mimeType: 'image/png' }] } }),
            (e) => send({ id: m.id, result: { isError: true, content: [{ type: 'text', text: (e as Error).message }] } }),
          );
        } else send({ id: m.id, error: { code: -32601, message: 'Method not found' } });
      }
    });
  });
  await new Promise<void>((ok, fail) => { server.once('error', fail); server.listen(pipe, ok); });
  return {
    link: { command: o.runtime.command, args: [bridge, pipe], env: o.runtime.env, host },
    close: () => { for (const s of sockets) s.destroy(); server.close(); try { rmSync(host, { recursive: true, force: true }); } catch { /* 다음 실행 때 치운다 */ } },
  };
}
