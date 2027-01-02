export type AgentId = string;
/** CLI로 부르는 AI. 나머지는 사용자가 API로 추가한다 */
export const BUILTIN: AgentId[] = ['claude', 'codex', 'gemini'];
/** 지금 쓸 수 있는 AI. 추가한 AI는 registerAgents로 넣는다 */
export const AGENTS: AgentId[] = [...BUILTIN];
export const AGENT_NAME: Record<AgentId, string> = { claude: '클로드', codex: '코덱스', gemini: '제미나이' };
/** 사용자가 추가한 AI. OpenAI 호환 API로 부른다 */
export interface CustomAgent { id: AgentId; name: string; url: string; /** 뺐어도 지난 대화에 이름이 나오게 남긴다 */ removed?: boolean }
/** 메인과 화면이 상태를 받을 때마다 부른다 */
export function registerAgents(custom: CustomAgent[]) {
  AGENTS.splice(BUILTIN.length, Infinity, ...custom.filter((c) => !c.removed).map((c) => c.id));
  for (const c of custom) AGENT_NAME[c.id] = c.name;
}
/** 앱의 파일 도구로만 파일을 고치는 AI */
export const writesByApp = (a: AgentId) => a !== 'claude' && a !== 'codex';

export interface Attachment { id: string; name: string; path: string; image: boolean }
export type Phase = 'summary' | 'chat' | 'roles' | 'opinion' | 'rebuttal' | 'conclusion';
export interface Message {
  id: string;
  from: AgentId | 'user' | 'system';
  text: string;
  at: number;
  phase?: Phase;
  role?: string;
  error?: boolean;
  attachments?: Attachment[];
}
/** todo 승인 전 · waiting 선행 작업 대기 · ready 검토 끝, 합치기 대기 */
export type TaskStatus = 'todo' | 'waiting' | 'running' | 'review' | 'ready' | 'failed' | 'merged' | 'discarded';
export interface Task {
  id: string;
  title: string;
  assignee: AgentId;
  detail: string;
  dependsOn: string[];
  status: TaskStatus;
  worktree?: string;
  branch?: string;
  /** 작업 폴더의 진짜 git 폴더. 작업 폴더 밖에 있다 */
  gitDir?: string;
  /** 작업을 시작한 커밋. diff의 기준 */
  base?: string;
  summary?: string;
  review?: { by: AgentId; text: string };
  error?: string;
}
export interface AgentSetting { enabled: boolean; model: string; effort: string }
export interface ModelOption { id: string; name: string; efforts: string[] }
export interface AgentInfo { agent: AgentId; /** 연결하지 못한 이유 */ error?: string; installed: boolean; loggedIn: boolean; models: ModelOption[]; efforts: string[]; /** 고르지 않았을 때 CLI가 쓰는 모델 이름과 추론 강도. 모르면 빈 문자열 */ base: { model: string; effort: string } }
export interface AgentUpdate { agent: AgentId; current: string; latest: string; available: boolean }
export interface SshServer { id: string; name: string; target: string; port: number; keyPath: string }
/** 사용자의 답을 기다리는 요청 */
export interface Request {
  id: string;
  roomId: string;
  agent: AgentId;
  kind: 'command' | 'ssh' | 'question' | 'site' | 'edit';
  text: string;
  where: string;
  /** 사용자가 알고 정해야 할 점 */
  note?: string;
}
export interface Answer { allow: boolean; always?: boolean; text?: string }
export interface GitFile { path: string; code: string; risky: boolean }
export interface GitStatus { repo: boolean; hasCommit: boolean; branch: string; remote: string; ahead: number; behind: number; upstream: boolean; files: GitFile[] }
export interface Project {
  id: string;
  name: string;
  path: string;
  groupId?: string;
  /** 목록에서 뺀 프로젝트. 같은 폴더를 다시 추가하면 대화와 함께 돌아온다 */
  hidden?: boolean;
}
export interface Group { id: string; name: string; collapsed?: boolean }
export interface Room {
  id: string;
  title: string;
  projectId: string | null;
  createdAt: number;
  updatedAt: number;
  messages: Message[];
  tasks: Task[];
  /** 앞 대화 요약. upTo는 요약에 들어간 마지막 메시지 */
  summary?: { text: string; upTo: string };
  /** AI가 크롬을 쓸 수 있는 방 */
  chrome?: boolean;
}
export interface TerminalInfo { id: string; projectId: string | null; shell: 'pwsh' | 'bash' }
export type RoomSummary = Omit<Room, 'messages' | 'tasks' | 'chrome' | 'summary'>;
export interface LimitWindow { label: string; remaining: number; resets: string }
export interface AgentLimit { agent: AgentId; windows: LimitWindow[]; error?: string }
export interface AppState {
  projects: Project[];
  groups: Group[];
  /** 맨 바깥 목록의 순서. 그룹과, 그룹에 없는 프로젝트의 id */
  top: string[];
  /** 오른쪽 칸(대화 목록, 분담표, Git)을 펼쳤는지 */
  panel: boolean;
  /** 왼쪽 칸(프로젝트)을 펼쳤는지 */
  nav: boolean;
  rooms: RoomSummary[];
  avatars: Partial<Record<AgentId | 'user', string>>;
  agents: Record<AgentId, AgentSetting>;
  custom: CustomAgent[];
  servers: SshServer[];
  /** 대화에서 답할 AI */
  chatWith: AgentId | 'all';
  /** AI가 하려는 일을 어디까지 묻지 않고 허용할지 */
  approval: Approval;
  theme: Theme;
  /** 답이 끝나면 다음에 할 말을 추천한다 */
  suggest: boolean;
}
/** ask 수정과 명령을 모두 묻는다 · edit 수정은 바로 · auto 안전한 명령은 AI가 대신 허용 · full 묻지 않는다 */
export const APPROVALS = ['ask', 'edit', 'auto', 'full'] as const;
export type Approval = (typeof APPROVALS)[number];
export type Theme = 'system' | 'light' | 'dark';
/** 고른 AI의 연결이 끊겼으면 연결된 첫 AI가 답한다 */
export const chatTarget = (chatWith: AppState['chatWith'], agents: AgentId[]): AgentId[] =>
  chatWith === 'all' ? agents : agents.includes(chatWith) ? [chatWith] : agents.slice(0, 1);
export interface Upload { name: string; data: ArrayBuffer }

/** 받아쓰기 모델. progress는 내려받는 중일 때만 0~1 */
export interface VoiceStatus { ready: boolean; size: number; progress: number | null }
export type AppEvent =
  | { type: 'voice'; status: VoiceStatus }
  | { type: 'state'; state: AppState }
  | { type: 'room'; room: Room }
  | { type: 'term'; id: string; data: string }
  | { type: 'term-exit'; id: string }
  | { type: 'suggest'; roomId: string; text: string }
  | { type: 'requests'; requests: Request[] }
  | { type: 'busy'; roomId: string; running: boolean; typing: AgentId[]; phase: Phase | null };
