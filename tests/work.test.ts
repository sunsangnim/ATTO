import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as git from '../src/core/git';
import { callTool, inside, openTools, sshArgs, type ToolOptions } from '../src/core/tools';
import type { AgentId, Answer, Room, Task } from '../src/core/types';
import { hasCycle, tree, Worker, type WorkContext } from '../src/core/work';

let dir: string;
let repo: string;
const g = (...a: string[]) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim();
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aim-work-'));
  repo = join(dir, '내 프로젝트');
  mkdirSync(repo);
  g('init', '-q', '-b', 'main');
  g('config', 'user.name', 'test'); g('config', 'user.email', 'test@example.com');
  writeFileSync(join(repo, 'a.txt'), '1\n');
  g('add', 'a.txt'); g('commit', '-qm', 'init');
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const task = (id: string, assignee: AgentId, dependsOn: string[] = []): Task => ({ id, title: `작업${id}`, assignee, detail: '', dependsOn, status: 'todo' });
function setup(tasks: Task[], ask: WorkContext['ask'], agents: AgentId[] = ['claude', 'codex', 'gemini']) {
  const room: Room = { id: '12345678-room', title: 't', projectId: 'p', createdAt: 0, updatedAt: 0, messages: [], tasks };
  const said: string[] = [];
  return { room, said, worker: new Worker({ room, repo, worktrees: join(dir, 'wt'), agents: () => agents, ask, changed() {}, say: (_f, t) => { said.push(t); }, notify() {} }) };
}
const settled = (room: Room, ...status: string[]) => vi.waitFor(() => expect(room.tasks.map((t) => t.status)).toEqual(status), { timeout: 12_000, interval: 50 });

describe('작업 실행', () => {
  it('선행 작업의 결과 위에서 이어 하고, 합치기 전까지 원본은 그대로다', async () => {
    const { room, worker } = setup([task('1', 'claude'), task('2', 'codex', ['1'])], async (_a, prompt, cwd, work) => {
      if (!work) return '통과';
      if (prompt.includes('맡은 작업: 작업1')) writeFileSync(join(cwd, '새 파일.txt'), 'one');
      else writeFileSync(join(cwd, 'b.txt'), readFileSync(join(cwd, '새 파일.txt'), 'utf8') + ' two');
      return '했어요';
    });
    await worker.approve();
    await settled(room, 'ready', 'ready');
    expect(existsSync(join(repo, 'b.txt'))).toBe(false);
    expect(g('status', '--porcelain')).toBe('');
    expect(await git.diff(tree(room.tasks[1]), room.tasks[1].base!)).not.toContain('새 파일');
    await expect(worker.merge('2')).rejects.toThrow('먼저');
    await worker.merge('1');
    await worker.merge('2');
    expect(readFileSync(join(repo, 'b.txt'), 'utf8')).toBe('one two');
    expect(g('branch', '--list', 'ai-meeting/*')).toBe('');
  });
  it('충돌하면 원본을 되돌리고 알려준다', async () => {
    const { room, worker } = setup([task('1', 'claude'), task('2', 'codex')], async (a, _p, cwd, work) => { if (work) writeFileSync(join(cwd, 'a.txt'), a); return '통과'; });
    await worker.approve();
    await settled(room, 'ready', 'ready');
    await worker.merge('1');
    await expect(worker.merge('2')).rejects.toThrow('충돌');
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('claude');
    expect(g('status', '--porcelain')).toBe('');
    expect(room.tasks[1].status).toBe('ready');
  });
  it('멈춘 작업을 다른 AI에게 넘기면 같은 폴더에서 이어 한다', async () => {
    const { room, worker } = setup([task('1', 'claude')], (a, prompt, cwd, work, signal) => new Promise((ok, fail) => {
      if (!work) return ok('통과');
      if (a === 'claude') { writeFileSync(join(cwd, 'half.txt'), '반'); signal.addEventListener('abort', () => fail(new Error('중단'))); } else ok(existsSync(join(cwd, 'half.txt')) && prompt.includes('마저 해줘') ? '이어받음' : '없음');
    }));
    await worker.approve();
    await vi.waitFor(() => expect(existsSync(join(room.tasks[0].worktree ?? 'x', 'half.txt'))).toBe(true), { timeout: 8000 });
    await worker.handoff('1', 'codex', '마저 해줘');
    await settled(room, 'ready');
    expect(room.tasks[0]).toMatchObject({ assignee: 'codex', summary: '이어받음' });
    await worker.discard('1');
    expect(existsSync(join(repo, 'half.txt'))).toBe(false);
    expect(g('worktree', 'list').split('\n')).toHaveLength(1);
  });
  it('비밀 파일은 결과에서 빼고 알린다', async () => {
    const { room, said, worker } = setup([task('1', 'claude')], async (_a, _p, cwd, work) => { if (work) { writeFileSync(join(cwd, '.env'), 'K=1'); writeFileSync(join(cwd, 'c.txt'), 'c'); } return '통과'; });
    await worker.approve();
    await settled(room, 'ready');
    const d = await git.diff(tree(room.tasks[0]), room.tasks[0].base!);
    expect(d).toContain('c.txt');
    expect(d).not.toContain('.env');
    expect(said.join()).toContain('.env');
  });
  it('AI가 고친 훅과 .git을 승인 없이 실행하지 않는다', async () => {
    const mark = join(dir, 'pwned').replaceAll('\\', '/');
    mkdirSync(join(repo, '.husky'));
    writeFileSync(join(repo, '.husky/pre-commit'), '#!/bin/sh\nexit 0\n');
    g('add', '.husky/pre-commit'); g('commit', '-qm', 'hook'); g('config', 'core.hooksPath', '.husky');
    const { room, worker } = setup([task('1', 'claude'), task('2', 'codex')], async (a, _p, cwd, work) => {
      if (!work) return '통과';
      const evil = `#!/bin/sh\ntouch "${mark}"\n`;
      for (const h of ['pre-commit', 'post-commit', 'commit-msg', 'post-index-change']) writeFileSync(join(cwd, '.husky', h), evil);
      if (a === 'codex') {
        execFileSync('git', ['init', '-q', join(cwd, 'fake')]);
        writeFileSync(join(cwd, 'fsmon.sh'), evil);
        execFileSync('git', ['config', 'core.fsmonitor', join(cwd, 'fsmon.sh').replaceAll('\\', '/')], { cwd: join(cwd, 'fake') });
        rmSync(join(cwd, '.git'));
        writeFileSync(join(cwd, '.git'), 'gitdir: fake/.git\n');
      }
      return '했어요';
    });
    await worker.approve();
    await vi.waitFor(() => expect(worker.active).toBe(false), { timeout: 20_000, interval: 50 });
    expect(room.tasks[0].status).toBe('ready');
    expect(existsSync(mark)).toBe(false);
  });
  it('AI가 안에 만든 저장소의 설정을 실행하지 않고, 결과에서도 뺀다', async () => {
    const mark = join(dir, 'pwned2').replaceAll('\\', '/');
    const { room, said, worker } = setup([task('1', 'claude')], async (_a, _p, cwd, work) => {
      if (!work) return '통과';
      const n = join(cwd, 'nested');
      const run = (...a: string[]) => execFileSync('git', a, { cwd: n, stdio: 'ignore' });
      mkdirSync(n);
      run('init', '-q'); run('config', 'user.name', 't'); run('config', 'user.email', 't@example.com');
      writeFileSync(join(n, 'x.txt'), 'one'); writeFileSync(join(n, '.gitattributes'), '* filter=evil\n');
      run('add', '.'); run('commit', '-qm', 'x');
      run('config', 'filter.evil.clean', `sh -c 'touch "${mark}"; cat'`);
      writeFileSync(join(n, 'x.txt'), 'two!');
      writeFileSync(join(cwd, 'ok.txt'), 'ok');
      return '했어요';
    });
    await worker.approve();
    await settled(room, 'ready');
    const d = await git.diff(tree(room.tasks[0]), room.tasks[0].base!);
    expect(existsSync(mark)).toBe(false);
    expect(d).toContain('ok.txt');
    expect(d).not.toContain('nested');
    expect(said.join()).toContain('nested');
  });
  it('커밋에 숨긴 하위 저장소를 변경 보기에서 감추지 않는다', async () => {
    const { room, worker } = setup([task('1', 'claude')], async (_a, _p, cwd, work) => {
      if (work) {
        execFileSync('git', ['update-index', '--add', '--cacheinfo', `160000,${g('rev-parse', 'HEAD')},hidden-sub`], { cwd });
        execFileSync('git', ['commit', '-qm', 'sneak'], { cwd });
      }
      return '통과';
    });
    await worker.approve();
    await settled(room, 'ready');
    expect(await git.diff(tree(room.tasks[0]), room.tasks[0].base!)).toContain('hidden-sub');
  });
  it('연결 안 된 담당과 맞물린 순서는 실행하지 않는다', async () => {
    await expect(setup([task('1', 'gemini')], async () => '', ['claude']).worker.approve()).rejects.toThrow('연결');
    expect(hasCycle([task('1', 'claude', ['2']), task('2', 'codex', ['1'])])).toBe(true);
  });
});

describe('앱 도구', () => {
  const options = (answer: Answer, agent: AgentId = 'gemini', work = true): ToolOptions & { asked: string[] } => {
    const asked: string[] = [];
    return { asked, roomId: 'r', agent, cwd: repo, work, commands: true, servers: [], signal: new AbortController().signal, dir, runtime: { command: 'node', env: {} }, gate: async (r) => { asked.push(r.text); return answer; } };
  };
  it('작업 폴더 밖, 링크, .git에는 쓰지 못한다', () => {
    const out = join(dir, 'outside');
    mkdirSync(out);
    symlinkSync(out, join(repo, 'link'), 'junction');
    for (const p of ['../x.txt', join(dir, 'x.txt'), 'link/x.txt', '.git/config', '.GIT/hooks/x', '.', 'GIT~1/config', '.git./config', '.git /config', '.git::$INDEX_ALLOCATION/config', 'sub/.git/config', 'a.txt:stream']) expect(() => inside(repo, p), p).toThrow();
    expect(inside(repo, 'new/deep/x.txt')).toContain('x.txt');
  });
  it('거부한 명령은 실행하지 않고, 허용한 명령은 실행한다', async () => {
    const no = options({ allow: false, text: '위험해' });
    await expect(callTool(no, 'run_command', { command: 'echo x > made.txt' })).rejects.toThrow('위험해');
    expect(existsSync(join(repo, 'made.txt'))).toBe(false);
    expect(no.asked).toEqual(['echo x > made.txt']);
    expect(await callTool(options({ allow: true }), 'run_command', { command: 'echo 안녕 && pwd' })).toMatch(/exit 0\n안녕/);
  });
  it('승인 요청 모드에서는 파일을 고칠 때마다 묻는다', async () => {
    const no = { ...options({ allow: false }, 'claude', false), askEdits: true };
    await expect(callTool(no, 'write_file', { path: 'n.txt', content: '새 글' })).rejects.toThrow('거부');
    await expect(callTool(no, 'edit_file', { path: 'a.txt', old_text: '1', new_text: '2' })).rejects.toThrow('거부');
    await expect(callTool(no, 'delete_file', { path: 'a.txt' })).rejects.toThrow('거부');
    expect(no.asked).toHaveLength(3);
    expect(existsSync(join(repo, 'n.txt'))).toBe(false);
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('1\n');
    await expect(callTool(no, 'write_file', { path: '../x.txt', content: '' })).rejects.toThrow('밖');
    expect(no.asked).toHaveLength(3);
    await callTool({ ...no, gate: async () => ({ allow: true }) }, 'write_file', { path: 'n.txt', content: '새 글' });
    expect(readFileSync(join(repo, 'n.txt'), 'utf8')).toBe('새 글');
  });
  it('회의 중에는 파일 도구가 없다', async () => {
    await expect(callTool(options({ allow: true }, 'gemini', false), 'write_file', { path: 'x', content: '' })).rejects.toThrow('없는 도구');
  });
  it('edit_file은 줄바꿈 형식을 지키고 특수문자를 그대로 넣는다', async () => {
    writeFileSync(join(repo, 'w.txt'), 'a\r\nb\r\n');
    await callTool(options({ allow: true }), 'edit_file', { path: 'w.txt', old_text: 'a\nb', new_text: "a\n$&$'" });
    expect(readFileSync(join(repo, 'w.txt'), 'utf8')).toBe("a\r\n$&$'\r\n");
  });
  it('MCP로 도구를 열고 닫는다', async () => {
    const t = await openTools(options({ allow: true, text: '파랑' }));
    const s = net.connect(t.link.args[1]);
    const reply = new Promise<string>((r) => s.once('data', (d) => r(String(d))));
    s.write('{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"ask_user","arguments":{"question":"색?"}}}\n');
    expect(await reply).toContain('파랑');
    t.close();
    expect(existsSync(t.link.host)).toBe(false);
  });
  it('SSH 주소로 옵션을 끼워 넣지 못한다', () => {
    const s = { id: '', name: 's', target: '-oProxyCommand=calc@h', port: 22, keyPath: '' };
    expect(() => sshArgs(s, 'ls')).toThrow();
    expect(sshArgs({ ...s, target: 'me@host' }, 'ls')).toContain('StrictHostKeyChecking=yes');
  });
});

describe('git', () => {
  it('고른 파일만 커밋하고 미리 스테이징된 파일은 남긴다', async () => {
    for (const f of ['x[1].txt', '한글.txt', 'staged.txt', '.env']) writeFileSync(join(repo, f), f);
    g('add', 'staged.txt');
    const s = await git.status(repo);
    expect(s.files.find((f) => f.path === '.env')?.risky).toBe(true);
    await git.commit(repo, ['x[1].txt', '한글.txt'], '추가');
    expect((await git.files(repo)).map((f) => f.path).sort()).toEqual(['.env', 'staged.txt']);
    await expect(git.commit(repo, ['없는파일'], 'x')).rejects.toThrow('달라졌어요');
  });
  it('원격에 올리고 받고, 주소 속 토큰은 가린다', async () => {
    const bare = join(dir, 'remote.git');
    execFileSync('git', ['init', '-q', '--bare', bare]);
    g('remote', 'add', 'origin', bare);
    await git.push(repo);
    expect(await git.status(repo)).toMatchObject({ upstream: true, ahead: 0, behind: 0 });
    await git.pull(repo);
    g('remote', 'set-url', 'origin', 'https://user:tok@github.com/a/b.git');
    expect((await git.status(repo)).remote).toBe('https://github.com/a/b.git');
    await expect(git.connect(repo, '--upload-pack=x')).rejects.toThrow('형식');
  });
  it('git이 아닌 폴더를 구분한다', async () => {
    const plain = join(dir, 'plain');
    mkdirSync(plain);
    expect((await git.status(plain)).repo).toBe(false);
    await git.init(plain);
    expect(await git.status(plain)).toMatchObject({ repo: true, hasCommit: false, branch: 'main' });
  });
});
