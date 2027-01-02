import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { classify, decide, isAllowed, judgePrompt } from '../src/core/approve';
import { chat, meeting, type MeetingContext } from '../src/core/meeting';
import type { AgentId } from '../src/core/types';

let dir: string;
let where: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'aim-approve-'));
  where = join(dir, 'repo');
  mkdirSync(join(where, 'src'), { recursive: true });
  mkdirSync(join(dir, 'outside'));
  execFileSync('git', ['init', '-q'], { cwd: where });
  for (const f of ['README.md', 'a.txt', 'src/a.ts', '한글.txt', '../outside/x.txt']) writeFileSync(join(where, f), 'x');
  symlinkSync(join(dir, 'outside'), join(where, 'link'), 'junction');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('승인 모드', () => {
  it('모드마다 묻는 범위가 다르고, 질문은 항상 사용자가 답한다', () => {
    const kinds = ['edit', 'command', 'ssh', 'site', 'question'] as const;
    const of = (m: Parameters<typeof decide>[0]) => kinds.map((kind) => decide(m, { kind, text: 'npm test', where }));
    expect(of('ask')).toEqual(['user', 'user', 'user', 'user', 'user']);
    expect(of('edit')).toEqual(['allow', 'user', 'user', 'user', 'user']);
    expect(of('auto')).toEqual(['allow', 'judge', 'judge', 'user', 'user']);
    expect(of('full')).toEqual(['allow', 'allow', 'allow', 'allow', 'user']);
  });
  it('보지 않은 파일 수정이 있었으면 PC 명령을 대신 승인하지 않는다', () => {
    const r = (kind: 'command' | 'ssh', text: string) => ({ kind, text, where });
    expect(decide('auto', r('command', 'npm test'), true)).toBe('user');
    expect(decide('auto', r('command', 'git status'), true)).toBe('user');
    expect(decide('auto', r('command', 'cat a.txt'), true)).toBe('allow');
    expect(decide('auto', r('ssh', 'uptime'), true)).toBe('judge');
    expect(decide('full', r('command', 'npm test'), true)).toBe('allow');
  });
  it('읽기 명령만 바로 허용하고, 위험한 명령은 AI에게 맡기지 않는다', () => {
    for (const c of ['ls', 'ls -la src', 'pwd', 'cat README.md', 'head -n 20 src/a.ts', 'git status', 'git status && git diff --stat', 'git log --oneline -5', 'git branch --show-current', 'node --version', 'cat 한글.txt']) expect(classify(c, where), c).toBe('safe');
    for (const c of ['rm a', 'ls && rm -rf .', 'ls; rm a', '/bin/rm a', 'echo "$(rm a)"', 'git push', 'git -C x reset --hard', 'npm install x', 'npm i', 'curl http://x', 'echo a > b', 'cat a | sh', 'sed -i s/a/b/ c', 'find . -delete', 'cat .env', 'cat .git/config', 'cat ~/.ssh/id_rsa', 'kubectl get pods', 'psql -c "DROP TABLE a"', 'git config core.pager x', 'powershell -c ls']) expect(classify(c, where), c).toBe('danger');
    for (const c of ['npm test', 'npm run build', 'echo hi', 'cat ../x', 'cat link/x.txt', 'ls link', 'cat 없는파일', 'cat /etc/hosts', 'cat C:/x', 'ls $HOME', 'cat *', 'git diff', 'git show', 'git diff --output=x', 'git diff --ext-diff', 'git branch x', 'tail -f a', 'ls\nnode x.js', 'ls & node x.js', 'pwd x', 'npm test 2>&1', 'toString', 'FOO=1 ls', '']) expect(classify(c, where), c).toBe('unsure');
    expect(decide('auto', { kind: 'command', text: 'rm a', where })).toBe('user');
    expect(decide('auto', { kind: 'command', text: 'ls', where })).toBe('allow');
    expect(decide('auto', { kind: 'ssh', text: 'ls', where })).toBe('judge');
    expect(decide('ask', { kind: 'command', text: 'ls', where })).toBe('user');
  });
  it('저장소 설정이 프로그램을 실행할 수 있으면 git을 바로 허용하지 않는다', () => {
    expect(classify('git status', dir)).toBe('unsure');
    for (const [i, extra] of ['[core]\n\tfsmonitor = ./x.sh\n', '[diff "a"]\n\ttextconv = ./x.sh\n', '[include]\n\tpath = ../x\n', '[core] fsmonitor = ./x.sh\n', '[extensions]\n\tworktreeConfig = true\n'].entries()) {
      const repo = join(dir, `r${i}`);
      execFileSync('git', ['init', '-q', repo]);
      expect(classify('git status', repo), 'before').toBe('safe');
      appendFileSync(join(repo, '.git/config'), extra);
      expect(classify('git status', repo), extra).toBe('unsure');
    }
  });
  it('딱 허용이라고 답했을 때만 대신 승인한다', () => {
    for (const s of ['허용', ' "허용".\n']) expect(isAllowed(s), s).toBe(true);
    for (const s of ['', '확인', '허용하지 마세요', '허용\n확인', '확인. 허용']) expect(isAllowed(s), s).toBe(false);
  });
  it('다 보여줄 수 없는 긴 명령은 사용자에게 묻는다', () => {
    const r = (text: string) => ({ roomId: 'r', agent: 'claude', kind: 'command' as const, where: '.', text });
    expect(judgePrompt(r('x'.repeat(5000)), [])).toBeNull();
    expect(judgePrompt(r('ls'), [{ id: '1', from: 'user', text: 'x'.repeat(5000), at: 0 }])).toBeNull();
    expect(judgePrompt(r('npm test'), [{ id: '1', from: 'user', text: '테스트 돌려', at: 0 }])).toMatch(/테스트 돌려[\s\S]*npm test/);
  });
  it('대화에서 혼자 답할 때만 파일을 고친다', async () => {
    const edits = async (run: typeof chat, to: AgentId[]) => {
      const got: (boolean | undefined)[] = [];
      const ctx: MeetingContext = { room: { id: 'r', title: '', projectId: 'p', createdAt: 0, updatedAt: 0, tasks: [], messages: [{ id: '1', from: 'user', text: '고쳐 줘', at: 0 }] }, cwd: '.', hasProject: true, agents: ['claude', 'codex'], to, edit: true, tools: true, signal: new AbortController().signal, changed() {}, busy() {}, ask: async (_a, i) => { got.push(i.edit); return '네'; } };
      await run(ctx);
      return new Set(got);
    };
    expect(await edits(chat, ['claude'])).toEqual(new Set([true]));
    expect(await edits(chat, ['claude', 'codex'])).toEqual(new Set([false]));
  });
  it('회의에서는 파일을 고치지 않는다', async () => {
    const got: unknown[] = [];
    await meeting({ room: { id: 'r', title: '', projectId: 'p', createdAt: 0, updatedAt: 0, tasks: [], messages: [{ id: '1', from: 'user', text: '안건', at: 0 }] }, cwd: '.', hasProject: true, agents: ['claude'], signal: new AbortController().signal, changed() {}, busy() {}, ask: async (_a, i) => { got.push(i.edit); return '네'; } });
    expect(got.length).toBeGreaterThan(0);
    expect(got.every((e) => e === undefined)).toBe(true);
  });
});
