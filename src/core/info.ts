import { spawn } from 'node:child_process';
import { executable, run } from './agents';
import { parseGemini } from './limits';
import type { AgentId, AgentInfo, ModelOption } from './types';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

export function parseCodexModels(out: string): ModelOption[] {
  const line = out.split(/\r?\n/).find((l) => l.startsWith('{"id":2,'));
  const data: any[] = (line && JSON.parse(line).result?.data) || [];
  return data.filter((m) => !m.hidden).map((m) => ({ id: m.model, name: m.displayName, efforts: (m.supportedReasoningEfforts ?? []).map((e: any) => e.reasoningEffort) }));
}

export function parseAgyModels(out: string): ModelOption[] {
  const models = new Map<string, ModelOption>();
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^(gemini-\S+)-(low|medium|high|xhigh|max)\t(.+?) \([^)]*\)\s*$/);
    if (!m) continue;
    const model = models.get(m[1]) ?? { id: m[1], name: m[3], efforts: [] };
    model.efforts.push(m[2]);
    models.set(m[1], model);
  }
  for (const m of models.values()) m.efforts.sort((a, b) => EFFORTS.indexOf(a) - EFFORTS.indexOf(b));
  return [...models.values()];
}

export async function agentInfo(agent: AgentId, cwd: string): Promise<AgentInfo> {
  const { file, pre } = executable(agent);
  const go = (args: string[], stdin = '', keepOpenMs?: number) => run({ file, args: [...pre, ...args], stdin }, { cwd, timeoutMs: 30_000, keepOpenMs });
  const info: AgentInfo = { agent, installed: true, loggedIn: false, models: [], efforts: EFFORTS };
  try {
    if (agent === 'claude') {
      info.loggedIn = JSON.parse((await go(['auth', 'status'])).out).loggedIn === true;
      info.models = [['fable', 'Fable'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']].map(([id, name]) => ({ id, name, efforts: EFFORTS }));
    } else if (agent === 'codex') {
      const status = await go(['login', 'status']);
      info.loggedIn = /^Logged in/m.test(status.out + status.err);
      if (info.loggedIn) {
        const rpc = [
          { id: 1, method: 'initialize', params: { clientInfo: { name: 'ai-meeting', version: '0.1.0' } } },
          { method: 'initialized' }, { id: 2, method: 'model/list', params: {} },
        ].map((m) => JSON.stringify(m)).join('\n') + '\n';
        info.models = parseCodexModels((await go(['app-server'], rpc, 6000)).out);
      }
    } else {
      // agy에는 로그인 확인 명령이 없어서 한도가 조회되는지로 판단한다
      const [usage, models] = await Promise.all([go(['usage']), go(['models'])]);
      info.loggedIn = parseGemini(usage.out).length > 0;
      info.models = parseAgyModels(models.out);
    }
  } catch (e) {
    if (/ENOENT|실행하지 못했어요/.test((e as Error).message)) info.installed = false;
  }
  return info;
}

/** 로그인은 각 CLI가 직접 처리하도록 새 콘솔 창에서 연다. 앱은 자격증명을 다루지 않는다. */
export function openLogin(agent: AgentId, cwd: string) {
  const { file, pre } = executable(agent);
  const args = agent === 'claude' ? ['auth', 'login'] : ['login'];
  spawn('cmd.exe', ['/c', 'start', '', file, ...pre, ...args], { cwd, stdio: 'ignore' }).on('error', () => {}).unref();
}
