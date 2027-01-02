import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AgentId, AgentSetting, Attachment } from './types';

export interface AskInput { prompt: string; cwd: string; attachments: Attachment[]; attachmentDir?: string; signal?: AbortSignal; setting?: AgentSetting; tools?: ToolLink; work?: boolean; /** 도구 없이 글로만 답한다 */ plain?: boolean; /** 대화에서 프로젝트 파일을 고친다. ask면 고칠 때마다 묻는다 */ edit?: Edit }
export type Edit = 'ask' | 'free';
/** 앱이 여는 도구 서버(MCP)에 붙는 방법. host는 안티그래비티 전용 설정 폴더 */
export interface ToolLink { command: string; args: string[]; env: Record<string, string>; host: string }
export type Ask = (agent: AgentId, input: AskInput) => Promise<string>;

export interface Command { file: string; args: string[]; stdin: string; cwd?: string }

const READ_TOOLS = ['Read', 'Glob', 'Grep', 'WebSearch'];
const TOOL_TIMEOUT_SEC = 7200;

function firstExisting(paths: string[], fallback: string): string {
  return paths.find((p) => existsSync(p)) ?? fallback;
}

export function executable(agent: AgentId): { file: string; pre: string[] } {
  if (agent === 'claude') return { file: firstExisting([join(homedir(), '.local/bin/claude.exe')], 'claude'), pre: [] };
  if (agent === 'gemini') return { file: firstExisting([join(process.env.LOCALAPPDATA ?? '', 'agy/bin/agy.exe')], 'agy'), pre: [] };
  // npm이 만든 codex.cmd는 셸 없이 실행할 수 없어서 node로 직접 부른다
  const script = join(process.env.APPDATA ?? '', 'npm/node_modules/@openai/codex/bin/codex.js');
  return existsSync(script) ? { file: 'node', pre: [script] } : { file: 'codex', pre: [] };
}

/**
 * CLI 실행 명령을 만든다. 기본은 읽기 전용이다.
 * work이면 cwd(작업 폴더) 안에서만 고칠 수 있다. 안티그래비티는 자체 쓰기가 폴더 밖까지 닿아서 항상 막고 앱 도구로만 고친다.
 * 명령 실행과 SSH는 앱 도구(room)로 하고, 그때마다 사용자가 승인한다.
 * 예외: 코덱스는 파일을 읽는 데도 자체 셸을 써서 끌 수 없다. 그 명령은 승인 없이 코덱스 샌드박스 안에서 돈다.
 */
export function agentCommand(agent: AgentId, input: AskInput): Command {
  const { file, pre } = executable(agent);
  const { tools, work, setting } = input;
  const dir = input.attachmentDir ? ['--add-dir', input.attachmentDir] : [];
  if (agent === 'claude') {
    const own = work ? [...READ_TOOLS, 'Edit', 'Write'] : READ_TOOLS;
    return {
      file,
      args: [...pre, '-p', '--restricted', '--strict-mcp-config', '--no-session-persistence', '--output-format', 'json',
        ...(tools ? ['--mcp-config', JSON.stringify({ mcpServers: { room: { command: tools.command, args: tools.args, env: tools.env } } })] : []),
        ...(work ? ['--permission-mode', 'acceptEdits'] : []),
        ...(setting?.model ? ['--model', setting.model] : []), ...(setting?.effort ? ['--effort', setting.effort] : []),
        '--tools', own.join(','), '--allowedTools', [...READ_TOOLS, ...(tools ? ['mcp__room'] : [])].join(','), ...dir],
      stdin: input.prompt,
    };
  }
  if (agent === 'codex') {
    const images = input.attachments.filter((a) => a.image).flatMap((a) => ['-i', a.path]);
    const conf = (key: string, value: unknown) => ['-c', `${key}=${JSON.stringify(value)}`];
    return {
      file,
      args: [...pre, 'exec', '-s', work ? 'workspace-write' : 'read-only', '--skip-git-repo-check', '--json',
        ...(setting?.model ? ['-m', setting.model] : []), ...(setting?.effort ? ['--effort', setting.effort] : []),
        ...(tools ? [
          ...conf('mcp_servers.room.command', tools.command), ...conf('mcp_servers.room.args', tools.args),
          ...Object.entries(tools.env).flatMap(([k, v]) => conf(`mcp_servers.room.env.${k}`, v)),
          ...conf('mcp_servers.room.tool_timeout_sec', TOOL_TIMEOUT_SEC), ...conf('mcp_servers.room.default_tools_approval_mode', 'approve'),
        ] : []),
        ...images, '-'],
      stdin: input.prompt,
    };
  }
  const rules = { allow: ['read_file(*)', ...(tools ? ['mcp(room/*)'] : [])], deny: ['write_file(*)', 'command(*)', 'execute_url(*)', ...(tools ? [] : ['mcp(*)'])] };
  // 추론 강도는 모델 이름 끝에 붙는다 (gemini-helium-high)
  const model = setting?.model ? ['--model', setting.effort ? `${setting.model}-${setting.effort}` : setting.model] : setting?.effort ? ['--effort', setting.effort] : [];
  if (tools) {
    mkdirSync(join(tools.host, '.agents'), { recursive: true });
    writeFileSync(join(tools.host, '.agents/mcp_config.json'), JSON.stringify({ mcpServers: { room: { command: tools.command, args: tools.args, env: tools.env, timeoutSeconds: TOOL_TIMEOUT_SEC } } }));
  }
  return {
    file,
    args: [...pre, '--settings', JSON.stringify({ permissions: rules, ...(tools ? { trustedWorkspaces: [tools.host] } : {}) }), ...model,
      '--disable-slash-commands', '--input-format', 'stream-json', '--output-format', 'stream-json', ...(tools ? ['--add-dir', input.cwd] : []), ...dir],
    stdin: JSON.stringify({ event: 'user', message: { content: tools ? `작업 대상 폴더: ${input.cwd}\n\n${input.prompt}` : input.prompt } }) + '\n',
    cwd: tools?.host,
  };
}

function jsonLines(out: string): any[] {
  return out.split(/\r?\n/).flatMap((line) => {
    try { return line.trim().startsWith('{') ? [JSON.parse(line)] : []; } catch { return []; }
  });
}

export function parseReply(agent: AgentId, out: string): string {
  const lines = jsonLines(out);
  if (agent === 'claude') {
    const r = lines.findLast((l) => l.type === 'result');
    if (!r) throw new Error('응답을 읽지 못했어요');
    if (r.is_error) throw new Error(String(r.result ?? '알 수 없는 오류'));
    return String(r.result).trim();
  }
  if (agent === 'codex') {
    const text = lines.findLast((l) => l.type === 'item.completed' && l.item?.type === 'agent_message')?.item.text;
    const failed = lines.findLast((l) => l.type === 'turn.failed' || l.type === 'error');
    if (!text) throw new Error(String(failed?.error?.message ?? failed?.message ?? '응답을 읽지 못했어요'));
    return String(text).trim();
  }
  const r = lines.findLast((l) => l.event === 'result')?.result;
  if (r?.status !== 'SUCCESS' || !r.response?.trim()) throw new Error(String(r?.error?.message ?? r?.error ?? '응답을 읽지 못했어요'));
  return String(r.response).trim();
}

export function run(cmd: Command, opts: { cwd: string; signal?: AbortSignal; timeoutMs: number; keepOpenMs?: number }): Promise<{ out: string; err: string }> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new Error('중단했어요'));
    const child = spawn(cmd.file, cmd.args, { cwd: opts.cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let reason: string | null = null;
    // 자식이 띄운 프로세스까지 같이 끝낸다
    const kill = (why: string) => {
      reason = why;
      if (child.pid && process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      else child.kill();
    };
    const onAbort = () => kill('중단했어요');
    const timer = setTimeout(() => kill('응답 시간이 초과됐어요'), opts.timeoutMs);
    const cleanup = () => { clearTimeout(timer); opts.signal?.removeEventListener('abort', onAbort); };
    opts.signal?.addEventListener('abort', onAbort);
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    child.on('error', (e) => { cleanup(); reject(new Error(`실행하지 못했어요: ${e.message}`)); });
    child.on('close', () => { cleanup(); if (reason) reject(new Error(reason)); else resolve({ out, err }); });
    child.stdin.on('error', () => {});
    child.stdin.write(cmd.stdin);
    if (opts.keepOpenMs) setTimeout(() => child.stdin.end(), opts.keepOpenMs);
    else child.stdin.end();
  });
}

export const ask: Ask = async (agent, input) => {
  const cmd = agentCommand(agent, input);
  // 도구를 쓰면 사용자의 승인을 기다리는 시간이 들어간다
  const { out, err } = await run(cmd, { cwd: cmd.cwd ?? input.cwd, signal: input.signal, timeoutMs: (input.tools ? 180 : 10) * 60_000 });
  try {
    return parseReply(agent, out);
  } catch (e) {
    const detail = err.trim().split(/\r?\n/).at(-1);
    throw new Error(detail ? `${(e as Error).message} (${detail.slice(0, 200)})` : (e as Error).message);
  }
};
