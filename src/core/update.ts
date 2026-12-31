import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { executable, run } from './agents';
import { AGENT_NAME, type AgentId, type AgentUpdate } from './types';

const NPM = 'https://registry.npmjs.org/-/package/';
const AGY = 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/windows_amd64.json';

export const versionOf = (text: string) => text.match(/\d+\.\d+\.\d+/)?.[0] ?? '';
export function newer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  const at = x.findIndex((n, i) => n !== y[i]);
  return at >= 0 && x[at] > y[at];
}

/** 클로드는 사용자가 고른 채널(stable, latest)을 따른다 */
function claudeChannel(): string {
  try { return JSON.parse(readFileSync(join(homedir(), '.claude/settings.json'), 'utf8')).autoUpdatesChannel === 'stable' ? 'stable' : 'latest'; } catch { return 'latest'; }
}
async function latest(agent: AgentId): Promise<string> {
  const get = async (url: string): Promise<any> => {
    const r = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(String(r.status));
    return r.json();
  };
  if (agent === 'claude') return versionOf(String((await get(`${NPM}@anthropic-ai%2fclaude-code/dist-tags`))[claudeChannel()]));
  if (agent === 'codex') return versionOf(String((await get(`${NPM}@openai%2fcodex/dist-tags`)).latest));
  return versionOf(String((await get(AGY)).version));
}
async function current(agent: AgentId, cwd: string): Promise<string> {
  const { file, pre } = executable(agent);
  return versionOf((await run({ file, args: [...pre, '--version'], stdin: '' }, { cwd, timeoutMs: 20_000 })).out);
}

/** 설치된 버전과 공식 서버의 최신 버전. 알 수 없으면 빈 문자열이다 */
export async function checkUpdate(agent: AgentId, cwd: string): Promise<AgentUpdate> {
  const [now, next] = await Promise.all([current(agent, cwd).catch(() => ''), latest(agent).catch(() => '')]);
  return { agent, current: now, latest: next, available: !!now && !!next && newer(next, now) };
}

/** 내려받기와 검증은 각 CLI의 update 명령에 맡긴다 */
export async function runUpdate(agent: AgentId, cwd: string): Promise<void> {
  const { file, pre } = executable(agent);
  if (agent === 'codex') {
    // npm은 켜져 있는 파일을 바꾸지 못해서 설치가 깨질 수 있다
    const busy = async () => /codex\.exe/i.test((await run({ file: 'tasklist', args: ['/FI', 'IMAGENAME eq codex.exe', '/NH', '/FO', 'CSV'], stdin: '' }, { cwd, timeoutMs: 20_000 })).out);
    // 앱이 한도를 읽느라 잠깐 켠 것이면 곧 꺼진다
    for (let i = 0; await busy(); i++) {
      if (i >= 12) throw new Error('코덱스가 다른 곳에서 켜져 있어요. 터미널이나 오르카의 코덱스를 닫고 다시 해 주세요');
      await new Promise((ok) => setTimeout(ok, 1000));
    }
  }
  const before = await current(agent, cwd);
  const { out, err } = await run({ file, args: [...pre, 'update'], stdin: '' }, { cwd, timeoutMs: 15 * 60_000 });
  const after = await current(agent, cwd).catch(() => '');
  if (after && newer(after, before)) return;
  const why = `${out}\n${err}`.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim().split(/\r?\n/).at(-1)?.trim().slice(0, 200);
  throw new Error(`${AGENT_NAME[agent]}를 업데이트하지 못했어요${why ? ` (${why})` : ''}`);
}
