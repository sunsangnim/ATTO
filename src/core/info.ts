import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { executable, run } from './agents';
import { parseGemini } from './limits';
import type { AgentId, AgentInfo, ModelOption } from './types';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** 클로드가 알려주는 모델 목록. 버전이 붙은 이름이 온다 (Opus 5.6) */
export function parseClaudeModels(out: string): { models: ModelOption[]; base: string } {
  const list: any[] = out.split(/\r?\n/).flatMap((l) => { try { return JSON.parse(l).response?.response?.models ?? []; } catch { return []; } });
  const models = list.filter((m) => m.value !== 'default').map((m) => ({ id: m.value, name: m.displayName, efforts: m.supportsEffort ? m.supportedEffortLevels ?? [] : [] }));
  const def = list.find((m) => m.value === 'default')?.resolvedModel;
  return { models, base: list.find((m) => m.value !== 'default' && m.resolvedModel === def)?.displayName ?? '' };
}

export function parseCodexBase(out: string, models: ModelOption[]) {
  const line = out.split(/\r?\n/).find((l) => l.startsWith('{"id":3,'));
  const c = (line && JSON.parse(line).result?.config) || {};
  return { model: models.find((m) => m.id === c.model)?.name ?? c.model ?? '', effort: c.model_reasoning_effort ?? '' };
}

export function parseCodexModels(out: string): ModelOption[] {
  const line = out.split(/\r?\n/).find((l) => l.startsWith('{"id":2,'));
  const data: any[] = (line && JSON.parse(line).result?.data) || [];
  return data.filter((m) => !m.hidden).map((m) => ({ id: m.model, name: m.displayName, efforts: (m.supportedReasoningEfforts ?? []).map((e: any) => e.reasoningEffort) }));
}

/** agy는 이름에서 버전을 빼고 준다. ID에 있으면 붙인다 (gemini-4-hydrogen → Gemini 4 Hydrogen) */
function withVersion(id: string, name: string): string {
  const v = id.match(/^gemini-(\d+(?:\.\d+)?)-/)?.[1];
  return v && !name.includes(v) ? name.replace(/^Gemini /, `Gemini ${v} `) : name;
}

export function parseAgyModels(out: string): ModelOption[] {
  const models = new Map<string, ModelOption>();
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^(gemini-\S+)-(low|medium|high|xhigh|max)\t(.+?) \([^)]*\)\s*$/);
    if (!m) continue;
    const model = models.get(m[1]) ?? { id: m[1], name: withVersion(m[1], m[3]), efforts: [] };
    model.efforts.push(m[2]);
    models.set(m[1], model);
  }
  for (const m of models.values()) m.efforts.sort((a, b) => EFFORTS.indexOf(a) - EFFORTS.indexOf(b));
  return [...models.values()];
}

/** agy는 기본 모델을 출력으로 알려주지 않고 로그에만 남긴다: label="Gemini Helium (High)" */
export function parseAgyBase(log: string, out: string) {
  const label = log.match(/selected model override to backend: label="([^"]+)"/)?.[1];
  const id = label && out.split(/\r?\n/).map((l) => l.split('\t')).find((c) => c[1]?.trim() === label)?.[0];
  const m = id && id.match(/^(.+)-(low|medium|high|xhigh|max)$/);
  return { model: (m && parseAgyModels(out).find((x) => x.id === m[1])?.name) || '', effort: (m && m[2]) || '' };
}

export async function agentInfo(agent: AgentId, cwd: string): Promise<AgentInfo> {
  const { file, pre } = executable(agent);
  const go = (args: string[], stdin = '', keepOpenMs?: number) => run({ file, args: [...pre, ...args], stdin }, { cwd, timeoutMs: 30_000, keepOpenMs });
  const info: AgentInfo = { agent, installed: true, loggedIn: false, models: [], efforts: EFFORTS, base: { model: '', effort: '' } };
  try {
    if (agent === 'claude') {
      info.loggedIn = JSON.parse((await go(['auth', 'status'])).out).loggedIn === true;
      if (info.loggedIn) {
        // 질문 없이 목록만 받는다. 회의 때와 같은 --restricted로 물어야 기본 모델이 맞는다
        const ask = JSON.stringify({ type: 'control_request', request_id: '1', request: { subtype: 'initialize' } }) + '\n';
        const r = parseClaudeModels((await go(['-p', '--restricted', '--strict-mcp-config', '--no-session-persistence', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], ask, 6000)).out);
        info.models = r.models;
        info.base.model = r.base;
      }
    } else if (agent === 'codex') {
      const status = await go(['login', 'status']);
      info.loggedIn = /^Logged in/m.test(status.out + status.err);
      if (info.loggedIn) {
        const rpc = [
          { id: 1, method: 'initialize', params: { clientInfo: { name: 'ai-meeting', version: '0.1.0' } } },
          { method: 'initialized' }, { id: 2, method: 'model/list', params: {} }, { id: 3, method: 'config/read', params: {} },
        ].map((m) => JSON.stringify(m)).join('\n') + '\n';
        const { out } = await go(['app-server'], rpc, 6000);
        info.models = parseCodexModels(out);
        info.base = parseCodexBase(out, info.models);
      }
    } else {
      // agy에는 로그인 확인 명령이 없어서 한도가 조회되는지로 판단한다
      const dir = await mkdtemp(join(tmpdir(), 'ai-meeting-agy-'));
      try {
        const log = join(dir, 'models.log');
        const [usage, models] = await Promise.all([go(['usage']), go(['--log-file', log, 'models'])]);
        info.loggedIn = parseGemini(usage.out).length > 0;
        info.models = parseAgyModels(models.out);
        info.base = parseAgyBase(await readFile(log, 'utf8').catch(() => ''), models.out);
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {}); // 로그에 계정 정보가 있을 수 있어 바로 지운다
      }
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
