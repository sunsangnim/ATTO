import { executable, run } from './agents';
import type { AgentId, AgentLimit, LimitWindow } from './types';

const when = (d: Date) => d.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

// 화면에서는 모두 "남은 비율"로 통일한다. 클로드와 코덱스는 쓴 비율을 준다.
export function parseClaude(out: string): LimitWindow[] {
  const text = String(JSON.parse(out).result);
  return [...text.matchAll(/^Current (session|week)([^:\n]*): (\d+)% used.*?resets (.+)$/gm)].map((m) => ({
    label: m[1] === 'session' ? '5시간' : /all models/.test(m[2]) ? '주간' : `주간${m[2]}`,
    remaining: clamp(100 - Number(m[3])),
    resets: m[4].replace(/\s*\([^)]*\)$/, ''),
  }));
}

export function parseCodex(out: string): LimitWindow[] {
  const line = out.split(/\r?\n/).find((l) => l.startsWith('{"id":2,'));
  const limits = line && JSON.parse(line).result?.rateLimits;
  if (!limits) return [];
  return [limits.primary, limits.secondary].filter(Boolean).map((w: any) => ({
    label: w.windowDurationMins >= 10080 ? '주간' : `${Math.round(w.windowDurationMins / 60)}시간`,
    remaining: clamp(100 - w.usedPercent),
    resets: when(new Date(w.resetsAt * 1000)),
  }));
}

export function parseGemini(out: string): LimitWindow[] {
  return out.split(/\r?\n/).flatMap((l) => {
    const m = l.match(/^Gemini[^\t]*\t(.+?) Limit Remaining\t(\d+)%\t(\S+)/);
    return m ? [{ label: m[1] === 'Weekly' ? '주간' : m[1], remaining: clamp(Number(m[2])), resets: when(new Date(m[3])) }] : [];
  });
}

async function read(agent: AgentId, cwd: string): Promise<LimitWindow[]> {
  const { file, pre } = executable(agent);
  const go = (args: string[], stdin = '', keepOpenMs?: number) =>
    run({ file, args: [...pre, ...args], stdin }, { cwd, timeoutMs: 40_000, keepOpenMs }).then((r) => r.out);
  if (agent === 'claude') return parseClaude(await go(['-p', '/usage', '--output-format', 'json', '--no-session-persistence']));
  if (agent === 'gemini') return parseGemini(await go(['usage']));
  const rpc = [
    { id: 1, method: 'initialize', params: { clientInfo: { name: 'ai-meeting', version: '0.1.0' } } },
    { method: 'initialized' },
    { id: 2, method: 'account/rateLimits/read' },
  ].map((m) => JSON.stringify(m)).join('\n') + '\n';
  return parseCodex(await go(['app-server'], rpc, 8000));
}

export async function readLimit(agent: AgentId, cwd: string): Promise<AgentLimit> {
  try {
    const windows = await read(agent, cwd);
    return windows.length ? { agent, windows } : { agent, windows, error: '확인 불가' };
  } catch {
    return { agent, windows: [], error: '확인 불가' };
  }
}
