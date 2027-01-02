import { describe, expect, it } from 'vitest';
import { decide, isAllowed, judgePrompt } from '../src/core/approve';
import { chat, meeting, type MeetingContext } from '../src/core/meeting';
import type { Edit } from '../src/core/agents';
import type { AgentId } from '../src/core/types';

describe('승인 모드', () => {
  it('모드마다 묻는 범위가 다르고, 질문은 항상 사용자가 답한다', () => {
    const kinds = ['edit', 'command', 'ssh', 'site', 'question'] as const;
    const of = (m: Parameters<typeof decide>[0]) => kinds.map((k) => decide(m, k));
    expect(of('ask')).toEqual(['user', 'user', 'user', 'user', 'user']);
    expect(of('edit')).toEqual(['allow', 'user', 'user', 'user', 'user']);
    expect(of('auto')).toEqual(['allow', 'judge', 'judge', 'judge', 'user']);
    expect(of('full')).toEqual(['allow', 'allow', 'allow', 'allow', 'user']);
  });
  it('딱 허용이라고 답했을 때만 대신 승인한다', () => {
    for (const s of ['허용', ' "허용".\n']) expect(isAllowed(s), s).toBe(true);
    for (const s of ['', '확인', '허용하지 마세요', '허용\n확인', '확인. 허용']) expect(isAllowed(s), s).toBe(false);
  });
  it('다 보여줄 수 없는 긴 명령은 사용자에게 묻는다', () => {
    const r = (text: string) => ({ roomId: 'r', agent: 'claude', kind: 'command' as const, where: '.', text });
    expect(judgePrompt(r('x'.repeat(5000)), [])).toBeNull();
    expect(judgePrompt(r('npm test'), [{ id: '1', from: 'user', text: '테스트 돌려', at: 0 }])).toMatch(/테스트 돌려[\s\S]*npm test/);
  });
  it('대화에서 혼자 답할 때만 파일을 고친다', async () => {
    const edits = async (run: typeof chat, to: AgentId[]) => {
      const got: (Edit | undefined)[] = [];
      const ctx: MeetingContext = { room: { id: 'r', title: '', projectId: 'p', createdAt: 0, updatedAt: 0, tasks: [], messages: [{ id: '1', from: 'user', text: '고쳐 줘', at: 0 }] }, cwd: '.', hasProject: true, agents: ['claude', 'codex'], to, edit: 'free', tools: true, signal: new AbortController().signal, changed() {}, busy() {}, ask: async (_a, i) => { got.push(i.edit); return '네'; } };
      await run(ctx);
      return new Set(got);
    };
    expect(await edits(chat, ['claude'])).toEqual(new Set(['free']));
    expect(await edits(chat, ['claude', 'codex'])).toEqual(new Set([undefined]));
  });
  it('회의에서는 파일을 고치지 않는다', async () => {
    const got: unknown[] = [];
    await meeting({ room: { id: 'r', title: '', projectId: 'p', createdAt: 0, updatedAt: 0, tasks: [], messages: [{ id: '1', from: 'user', text: '안건', at: 0 }] }, cwd: '.', hasProject: true, agents: ['claude'], signal: new AbortController().signal, changed() {}, busy() {}, ask: async (_a, i) => { got.push(i.edit); return '네'; } });
    expect(got.length).toBeGreaterThan(0);
    expect(got.every((e) => e === undefined)).toBe(true);
  });
});
