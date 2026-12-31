import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { GitFile, GitStatus } from './types';

function exec(file: string, cwd: string, args: string[], input = ''): Promise<string> {
  return new Promise((resolve, reject) => {
    // 로그인 창을 기다리며 멈추지 않게 한다
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C.UTF-8' };
    const child = execFile(file, args, { cwd, env, windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 180_000 }, (e, out, err) => {
      if (!e) resolve(out);
      else reject(new Error((err || out || e.message).trim().split('\n').slice(-4).join('\n').slice(0, 600)));
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}
export const git = (cwd: string, args: string[], input?: string) => exec('git', cwd, ['-c', 'core.quotepath=false', ...args], input);
/**
 * AI가 고친 작업 폴더에서 앱이 부르는 git. 폴더 안의 .git 파일과 훅을 믿지 않는다.
 * 그러지 않으면 AI가 고친 훅이나 설정이 승인 없이 내 권한으로 실행될 수 있다.
 */
export interface Tree { path: string; gitDir: string }
const safe = (t: Tree) => ['--git-dir', t.gitDir, '--work-tree', t.path, '-c', `core.hooksPath=${t.gitDir}/no-hooks`, '-c', 'core.fsmonitor=false',
  // 안에 있는 다른 저장소로 들어가면 그 저장소의 설정(필터 등)이 실행된다
  '-c', 'diff.ignoreSubmodules=all', '-c', 'submodule.recurse=false'];
/** 안에 만든 다른 저장소이거나 그 안의 파일인지 */
const nested = (root: string, path: string) => {
  const parts = path.replace(/\/$/, '').split('/');
  return path.endsWith('/') || parts.some((_, i) => existsSync(join(root, ...parts.slice(0, i + 1), '.git')));
};

const attempt = (cwd: string, args: string[]) => git(cwd, args).then((s) => s.trim(), () => '');

const RISKY = /(^|\/)(\.env(\.|$)|id_(rsa|ed25519|ecdsa|dsa)|\.npmrc$|\.netrc$|\.git-credentials$|credentials?(\.|$)|secrets?(\.|$)|service-account)|\.(pem|key|p12|pfx|jks|keystore|ppk)$/i;
export const isRisky = (path: string) => RISKY.test(path) && !/\.env\.(example|sample|template)$/i.test(path);

export async function files(cwd: string, pre: string[] = []): Promise<GitFile[]> {
  const parts = (await git(cwd, [...pre, 'status', '--porcelain=v1', '-z', '-uall', '--no-renames', ...(pre.length ? ['--ignore-submodules=all'] : [])])).split('\0').filter(Boolean);
  return parts.map((p) => ({ code: p.slice(0, 2).trim(), path: p.slice(3), risky: isRisky(p.slice(3)) }));
}

export async function status(cwd: string): Promise<GitStatus> {
  const none: GitStatus = { repo: false, hasCommit: false, branch: '', remote: '', ahead: 0, behind: 0, upstream: false, files: [] };
  if (!existsSync(cwd) || (await attempt(cwd, ['rev-parse', '--is-inside-work-tree'])) !== 'true') return none;
  const [head, branch, remote, counts, list] = await Promise.all([
    attempt(cwd, ['rev-parse', '--verify', 'HEAD']), attempt(cwd, ['symbolic-ref', '--short', 'HEAD']),
    attempt(cwd, ['remote', 'get-url', 'origin']), attempt(cwd, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}']), files(cwd),
  ]);
  const [ahead, behind] = counts ? counts.split(/\s+/).map(Number) : [0, 0];
  // 주소에 토큰이 들어 있으면 화면에 보이지 않게 가린다
  return { repo: true, hasCommit: !!head, branch: branch || '(브랜치 없음)', remote: remote.replace(/\/\/[^@/]+@/, '//'), ahead, behind, upstream: !!counts, files: list };
}

/** 고른 파일만 커밋한다. 미리 스테이징된 다른 파일은 건드리지 않는다. */
export async function commit(cwd: string, paths: string[], message: string, pre: string[] = []) {
  if (!paths.length) throw new Error('커밋할 파일을 골라 주세요');
  if (!message.trim()) throw new Error('커밋 메시지를 적어 주세요');
  const known = new Set((await files(cwd, pre)).map((f) => f.path));
  if (paths.some((p) => !known.has(p))) throw new Error('바뀐 파일 목록이 달라졌어요. 새로고침해 주세요');
  const list = ['--pathspec-from-file=-', '--pathspec-file-nul'];
  const input = paths.join('\0');
  await git(cwd, [...pre, '--literal-pathspecs', 'add', ...list], input);
  await git(cwd, [...pre, '--literal-pathspecs', 'commit', '-m', message, '--only', ...list], input);
}

export const init = (cwd: string) => git(cwd, ['init', '-b', 'main']);
export const pull = (cwd: string) => git(cwd, ['pull', '--ff-only']);
export async function push(cwd: string) {
  const s = await status(cwd);
  if (!s.remote) throw new Error('먼저 GitHub 저장소를 연결해 주세요');
  await git(cwd, s.upstream ? ['push'] : ['push', '-u', 'origin', 'HEAD']);
}
export async function connect(cwd: string, url: string) {
  if (!/^(https:\/\/[\w.-]+\/|git@[\w.-]+:)[\w./~-]+$/.test(url)) throw new Error('저장소 주소 형식이 맞지 않아요');
  await git(cwd, (await attempt(cwd, ['remote', 'get-url', 'origin'])) ? ['remote', 'set-url', 'origin', url] : ['remote', 'add', 'origin', url]);
}
export async function createGithub(cwd: string, name: string, isPublic: boolean) {
  if (!/^[\w.-]+$/.test(name) || name.startsWith('-')) throw new Error('저장소 이름은 영문, 숫자, -, _, . 만 쓸 수 있어요');
  await exec('gh', cwd, ['repo', 'create', name, isPublic ? '--public' : '--private', '--source', '.', '--remote', 'origin']);
}

/** 현재 커밋에서 갈라진 작업 폴더를 만들고, 선행 작업의 브랜치를 합쳐 둔다. */
export async function addWorktree(repo: string, path: string, branch: string, deps: string[]): Promise<{ base: string; gitDir: string }> {
  // AI가 손대기 전에 git 폴더 위치를 기억해 둔다
  await git(repo, ['-c', `core.hooksPath=${path}.no-hooks`, 'worktree', 'add', '-b', branch, path, 'HEAD']);
  const gitDir = (await git(path, ['rev-parse', '--absolute-git-dir'])).trim();
  const pre = safe({ path, gitDir });
  for (const d of deps) await mergeInto(path, d, `선행 작업 합치기: ${d}`, pre);
  return { base: (await git(path, [...pre, 'rev-parse', 'HEAD'])).trim(), gitDir };
}

export async function mergeInto(cwd: string, branch: string, message: string, pre: string[] = []) {
  if (await attempt(cwd, [...pre, 'rev-parse', '--verify', 'MERGE_HEAD'])) throw new Error('이미 진행 중인 병합이 있어요. 먼저 마무리해 주세요');
  try {
    await git(cwd, [...pre, 'merge', '--no-ff', '-m', message, branch]);
  } catch (e) {
    const conflicts = await attempt(cwd, [...pre, 'diff', '--name-only', '--diff-filter=U']);
    if (await attempt(cwd, [...pre, 'rev-parse', '--verify', 'MERGE_HEAD'])) await git(cwd, [...pre, 'merge', '--abort']);
    throw new Error(conflicts ? `같은 곳을 고쳐서 충돌해요: ${conflicts.split('\n').join(', ')}` : (e as Error).message);
  }
}

/** 작업 폴더의 변경을 작업 브랜치에 남긴다. 비밀 파일로 보이는 것과 안에 만든 다른 저장소는 빼고 알려준다. */
export async function saveWork(t: Tree, message: string): Promise<{ skipped: string[] }> {
  const list = await files(t.path, safe(t));
  const skip = (f: GitFile) => f.risky || nested(t.path, f.path);
  const good = list.filter((f) => !skip(f)).map((f) => f.path);
  if (good.length) await commit(t.path, good, message, safe(t));
  return { skipped: list.filter(skip).map((f) => f.path) };
}

export const diff = (t: Tree, base: string) => git(t.path, [...safe(t), 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none', '--submodule=short', base, 'HEAD']);

export async function removeWorktree(repo: string, path: string, branch: string) {
  if (existsSync(path)) await git(repo, ['worktree', 'remove', '--force', path]);
  await git(repo, ['worktree', 'prune']);
  if (await attempt(repo, ['rev-parse', '--verify', `refs/heads/${branch}`])) await git(repo, ['branch', '-D', branch]);
}
