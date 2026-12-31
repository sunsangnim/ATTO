import { join } from 'node:path';
import * as git from './git';
import { transcript } from './context';
import { base } from './meeting';
import { AGENT_NAME, type AgentId, type Room, type Task } from './types';

export interface WorkContext {
  room: Room;
  repo: string;
  worktrees: string;
  agents: () => AgentId[];
  chrome?: () => boolean;
  ask: (agent: AgentId, prompt: string, cwd: string, work: boolean, signal: AbortSignal) => Promise<string>;
  changed: () => void;
  say: (from: AgentId | 'system', text: string, error?: boolean) => void;
  notify: (title: string, body: string) => void;
}

export const tree = (t: Task): git.Tree => {
  if (!t.worktree || !t.gitDir) throw new Error('작업 폴더 정보가 없어요. 이 작업은 버리고 다시 실행해 주세요');
  return { path: t.worktree, gitDir: t.gitDir };
};
const FINISHED = new Set(['ready', 'merged']);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n…(이하 생략)` : s);

/** 대화방 하나의 작업들을 순서에 맞춰 돌린다. */
export class Worker {
  private jobs = new Map<string, AbortController>();
  constructor(private ctx: WorkContext) {}

  get active() { return this.jobs.size > 0; }
  task(id: string): Task {
    const t = this.ctx.room.tasks.find((x) => x.id === id);
    if (!t) throw new Error('작업을 찾을 수 없어요');
    return t;
  }

  async approve() {
    const s = await git.status(this.ctx.repo);
    if (!s.repo || !s.hasCommit) throw new Error('git 저장소이고 커밋이 하나 이상 있어야 실행할 수 있어요');
    const todo = this.ctx.room.tasks.filter((t) => t.status === 'todo');
    const ready = this.ctx.agents();
    const missing = todo.find((t) => !ready.includes(t.assignee));
    if (missing) throw new Error(`${AGENT_NAME[missing.assignee]}가 연결돼 있지 않아요. "${missing.title}"의 담당을 바꿔 주세요`);
    if (hasCycle(this.ctx.room.tasks)) throw new Error('작업 순서가 서로 물려 있어요. 선행 작업을 고쳐 주세요');
    for (const t of todo) t.status = 'waiting';
    this.ctx.changed();
    this.next();
  }

  /** 선행 작업이 끝난 것부터 시작한다. 같은 AI는 한 번에 하나만 한다. */
  private next() {
    for (const t of this.ctx.room.tasks.filter((x) => x.status === 'waiting')) {
      const deps = t.dependsOn.map((d) => this.ctx.room.tasks.find((x) => x.id === d)).filter((d) => !!d);
      const lazy = this.ctx.room.tasks.some((x) => x.assignee === t.assignee && x.status === 'running');
      if (!lazy && deps.every((d) => FINISHED.has(d.status))) void this.start(t);
    }
  }

  private async start(t: Task, note = '') {
    const { ctx } = this;
    const abort = new AbortController();
    this.jobs.set(t.id, abort);
    Object.assign(t, { status: 'running', error: undefined, review: undefined });
    ctx.changed();
    try {
      if (!t.worktree) {
        const path = join(ctx.worktrees, ctx.room.id.slice(0, 8), t.id);
        const branch = `ai-meeting/${ctx.room.id.slice(0, 8)}-${t.id}`;
        // 합친 작업은 이미 원본에 들어 있다
        const deps = t.dependsOn.map((d) => this.task(d)).filter((d) => d.status === 'ready').map((d) => d.branch!);
        try { Object.assign(t, await git.addWorktree(ctx.repo, path, branch, deps)); } catch (e) { await git.removeWorktree(ctx.repo, path, branch).catch(() => {}); throw e; }
        Object.assign(t, { worktree: path, branch });
        ctx.changed();
      }
      abort.signal.throwIfAborted();
      t.summary = await ctx.ask(t.assignee, this.prompt(t, note), t.worktree!, true, abort.signal);
      const { skipped } = await git.saveWork(tree(t), t.title);
      if (skipped.length) ctx.say('system', `비밀 파일이거나 안에 만든 다른 저장소라서 결과에서 뺐어요: ${skipped.join(', ')}`);
      ctx.say(t.assignee, `**${t.title}** 작업을 마쳤어요.\n\n${t.summary}`);
      const changes = await git.diff(tree(t), t.base!);
      const reviewer = ctx.agents().find((a) => a !== t.assignee && !ctx.room.tasks.some((x) => x.assignee === a && x.status === 'running')) ?? ctx.agents().find((a) => a !== t.assignee);
      if (reviewer && changes.trim()) {
        t.status = 'review';
        ctx.changed();
        this.next();
        try {
          const text = await ctx.ask(reviewer, reviewPrompt(reviewer, t, changes), t.worktree!, false, abort.signal);
          t.review = { by: reviewer, text };
          ctx.say(reviewer, `**${t.title}** 검토\n\n${text}`);
        } catch (e) {
          abort.signal.throwIfAborted();
          ctx.say('system', `검토하지 못했어요: ${(e as Error).message}`, true);
        }
      }
      t.status = 'ready';
      ctx.notify('작업이 끝났어요', t.title);
    } catch (e) {
      // 넘기기로 멈춘 경우에는 새 담당이 상태를 이어받는다
      t.status = 'failed';
      t.error = abort.signal.aborted ? '중단했어요' : (e as Error).message;
      if (!abort.signal.aborted) { ctx.say('system', `"${t.title}" 작업이 멈췄어요: ${t.error}`, true); ctx.notify('작업이 멈췄어요', t.title); }
    } finally {
      this.jobs.delete(t.id);
      ctx.changed();
      this.next();
    }
  }

  private prompt(t: Task, note: string): string {
    return [
      base({ agent: t.assignee, hasProject: true, work: true, tools: true, chrome: this.ctx.chrome?.() }),
      `<회의>\n${transcript(this.ctx.room, 30_000)}\n</회의>`,
      `네가 맡은 작업: ${t.title}\n${t.detail}`,
      note && `추가 지시와 지금까지의 맥락:\n${note}\n작업 폴더에는 앞서 한 변경이 이미 들어 있어. 먼저 확인하고 이어서 해.`,
      '맡은 작업만 하고 범위를 넓히지 마. git 커밋은 앱이 하니까 하지 마. 끝나면 무엇을 바꿨는지, 확인한 것과 확인하지 못한 것을 짧게 보고해.',
    ].filter(Boolean).join('\n\n');
  }

  stop(id: string) { this.jobs.get(id)?.abort(); }
  stopAll() { for (const j of this.jobs.values()) j.abort(); }

  /** 같은 작업 폴더에서 다시 하거나 다른 AI에게 넘긴다. */
  async handoff(id: string, to: AgentId, note: string) {
    const t = this.task(id);
    if (!['running', 'review', 'ready', 'failed'].includes(t.status)) throw new Error('지금은 넘길 수 없는 작업이에요');
    if (!this.ctx.agents().includes(to)) throw new Error(`${AGENT_NAME[to]}가 연결돼 있지 않아요`);
    if (this.ctx.room.tasks.some((x) => x !== t && x.assignee === to && x.status === 'running')) throw new Error(`${AGENT_NAME[to]}가 다른 작업을 하고 있어요`);
    this.stop(id);
    for (let i = 0; this.jobs.has(id) && i < 100; i++) await new Promise((r) => setTimeout(r, 100));
    if (this.jobs.has(id)) throw new Error('앞선 작업이 아직 멈추지 않았어요. 잠시 뒤 다시 해 주세요');
    const context = [note, t.summary && `${AGENT_NAME[t.assignee]}의 보고:\n${t.summary}`, t.review && `${AGENT_NAME[t.review.by]}의 검토:\n${t.review.text}`, t.error && `멈춘 이유: ${t.error}`].filter(Boolean).join('\n\n');
    this.ctx.say('system', t.assignee === to ? `${AGENT_NAME[to]}가 "${t.title}"을 이어서 해요` : `"${t.title}"을 ${AGENT_NAME[t.assignee]}에서 ${AGENT_NAME[to]}로 넘겼어요`);
    t.assignee = to;
    void this.start(t, context || '이어서 진행해.');
  }

  async merge(id: string) {
    const t = this.task(id);
    if (t.status !== 'ready') throw new Error('아직 합칠 수 없는 작업이에요');
    const before = t.dependsOn.map((d) => this.task(d)).find((d) => d.status !== 'merged');
    if (before) throw new Error(`먼저 "${before.title}"을 합쳐 주세요`);
    await git.mergeInto(this.ctx.repo, t.branch!, t.title);
    t.status = 'merged';
    await this.clean(t);
    this.next();
  }

  async discard(id: string) {
    const t = this.task(id);
    if (this.jobs.has(id)) throw new Error('먼저 작업을 멈춰 주세요');
    if (t.status === 'merged') throw new Error('이미 합친 작업이에요');
    const user = this.ctx.room.tasks.find((x) => x.dependsOn.includes(id) && x.worktree);
    if (user) throw new Error(`"${user.title}"이 이 작업 위에서 진행됐어요. 그 작업을 먼저 버려 주세요`);
    t.status = 'discarded';
    await this.clean(t);
  }

  private async clean(t: Task) {
    // 뒤 작업이 시작할 때는 원본에 합쳐진 내용을 쓰므로 브랜치를 지워도 된다
    if (t.worktree) await git.removeWorktree(this.ctx.repo, t.worktree, t.branch!).catch((e) => this.ctx.say('system', `작업 폴더를 지우지 못했어요: ${(e as Error).message}`, true));
    t.worktree = undefined;
    this.ctx.changed();
  }
}

function reviewPrompt(agent: AgentId, t: Task, changes: string): string {
  return [
    base({ agent, hasProject: true }),
    `${AGENT_NAME[t.assignee]}가 한 작업을 검토해. 현재 폴더에 결과가 들어 있어.\n작업: ${t.title}\n${t.detail}`,
    `<보고>\n${t.summary}\n</보고>\n<diff>\n${clip(changes, 60_000)}\n</diff>`,
    '첫 줄에 "통과" 또는 "수정 필요"만 쓰고, 그 아래에 실제 문제만 파일 이름과 함께 짧게 적어. 취향 차이는 문제로 치지 마.',
  ].join('\n\n');
}

export function hasCycle(tasks: Task[]): boolean {
  const state = new Map<string, 1 | 2>();
  const visit = (id: string): boolean => {
    if (state.get(id) === 1) return true;
    if (state.get(id) === 2) return false;
    state.set(id, 1);
    const loop = (tasks.find((t) => t.id === id)?.dependsOn ?? []).some(visit);
    state.set(id, 2);
    return loop;
  };
  return tasks.some((t) => visit(t.id));
}
