import { AGENT_NAME, type Attachment, type AgentId, type Message, type Room } from './types';

/** 넘길 대화가 이 글자 수를 넘으면 앞부분을 요약한다 */
export const SUMMARIZE_AT = 30_000;
/** 요약하지 않고 원문으로 남기는 최근 대화 */
const KEEP = 10_000;
/** 이보다 적으면 요약해도 얻는 게 없다 */
const WORTH = 5_000;
/** 요약이 실패해도 이보다 많이 보내지 않는다 */
const MAX = 60_000;

type Talk = Pick<Room, 'messages' | 'summary'>;

export function line(m: Message): string {
  const name = m.from === 'user' ? '사용자' : AGENT_NAME[m.from as AgentId];
  const files = m.attachments?.length ? `\n[첨부: ${m.attachments.map((a) => a.path).join(', ')}]` : '';
  return `### ${name}\n${m.text}${files}`;
}
const said = (messages: Message[]) => messages.filter((m) => m.from !== 'system');
/** 요약에 들어간 마지막 메시지의 다음 자리 */
const start = (room: Talk) => (room.summary ? room.messages.findIndex((m) => m.id === room.summary!.upTo) + 1 : 0);
const length = (messages: Message[]) => said(messages).reduce((n, m) => n + line(m).length + 2, 0);

/** AI에게 넘기는 대화의 글자 수 */
export const talkSize = (room: Talk) => (room.summary?.text.length ?? 0) + length(room.messages.slice(start(room)));

/** AI에게 넘기는 대화. 요약이 있으면 요약과 그 뒤의 원문이다 */
export function transcript(room: Talk, max = MAX): string {
  const at = start(room);
  const files = room.messages.slice(0, at).flatMap((m) => m.attachments ?? []).slice(-20).map((a) => a.path);
  const head = room.summary && at ? `### 앞 대화 요약\n${room.summary.text}${files.length ? `\n[앞서 올린 첨부: ${files.join(', ')}]` : ''}\n\n` : '';
  const recent = said(room.messages.slice(at)).map(line).join('\n\n');
  const left = max - head.length;
  return head + (recent.length > left ? `(중간 생략)\n${recent.slice(-left)}` : recent);
}

/** 지금 요약할 메시지. 최근 대화와 이번에 답할 메시지는 원문으로 남긴다 */
export function toSummarize(room: Talk): Message[] {
  if (talkSize(room) <= SUMMARIZE_AT) return [];
  const at = start(room);
  let end = turnStart(room.messages);
  for (let kept = length(room.messages.slice(end)); end > at; end--) {
    kept += length([room.messages[end - 1]]);
    if (kept > KEEP) break;
  }
  const old = room.messages.slice(at, end);
  return length(old) < WORTH ? [] : old;
}

/** 이번에 답할 사용자 메시지의 자리 */
export const turnStart = (messages: Message[]) => Math.max(0, messages.findLastIndex((m) => m.from === 'user'));
/** 마지막 회의를 시작한 사용자 메시지의 자리 */
export function meetingStart(messages: Message[]): number {
  const roles = messages.findLastIndex((m) => m.phase === 'roles');
  return turnStart(roles < 0 ? messages : messages.slice(0, roles));
}
/** 새로 올린 첨부만 붙인다. 예전 것은 대화에 적힌 경로로 읽는다 */
export const filesFrom = (messages: Message[], from: number): Attachment[] => messages.slice(from).flatMap((m) => m.attachments ?? []).slice(-10);
