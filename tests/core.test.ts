import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { agentCommand, parseReply, type Ask } from '../src/core/agents';
import { parseAgyBase, parseAgyModels, parseClaudeModels, parseCodexBase } from '../src/core/info';
import { parseClaude, parseCodex, parseGemini } from '../src/core/limits';
import { chat, meeting, mentions, parseTasks, replaceTodo, type MeetingContext } from '../src/core/meeting';
import { greeting } from '../src/renderer/greeting';
import { filesFrom, meetingStart, SUMMARIZE_AT, talkSize, toSummarize, transcript } from '../src/core/context';
import { cleanSuggestion, lightSetting } from '../src/core/suggest';
import { newer, versionOf } from '../src/core/update';
import { byDay } from '../src/renderer/Sessions';
import { downloadVoice, voiceReady } from '../src/core/voiceModel';
import { Store } from '../src/core/store';
import { chatTarget, type Room } from '../src/core/types';

const room = (text = '안건'): Room => ({ id: 'r', title: 't', projectId: null, createdAt: 0, updatedAt: 0, tasks: [], messages: [{ id: 'm', from: 'user', text, at: 0 }] });
const context = (ask: Ask, r = room(), abort = new AbortController()): MeetingContext =>
  ({ room: r, agents: ['claude', 'codex', 'gemini'], cwd: '.', hasProject: false, signal: abort.signal, ask, changed() {}, busy() {} });

const ROLES = '{"chair":"codex","roles":{"claude":"설계","codex":"구현","gemini":"대안"}}';
const END = '결론입니다\n```json\n{"tasks":[{"id":"1","title":"A","assignee":"codex","detail":"d","dependsOn":["9"]},{"id":"2","title":"B","assignee":"claude","detail":"d","dependsOn":["1"]}]}\n```';
const script: Ask = async (agent, { prompt }) =>
  prompt.includes('JSON만 답해') ? ROLES : prompt.includes('네가 의장이야') ? END : prompt.includes('틀렸거나 빠진') ? `${agent} 반박` : `${agent} 의견`;

describe('회의 진행', () => {
  it('의견, 반박, 결론 순서로 진행하고 분담표를 만든다', async () => {
    const ctx = context(script);
    await meeting(ctx);
    expect(ctx.room.messages.map((m) => m.phase)).toEqual([undefined, 'roles', 'opinion', 'opinion', 'opinion', 'rebuttal', 'rebuttal', 'rebuttal', 'conclusion']);
    expect(ctx.room.messages.at(-1)).toMatchObject({ from: 'codex', text: '결론입니다' });
    expect(ctx.room.tasks.map((t) => t.dependsOn)).toEqual([[], ['1']]);
  });
  it('의견 단계에서는 다른 AI의 의견을 보여주지 않는다', async () => {
    const seen: string[] = [];
    await meeting(context(async (a, i) => { if (i.prompt.includes('다음 단계에서 보게')) seen.push(i.prompt); return script(a, i); }));
    expect(seen).toHaveLength(3);
    expect(seen.some((p) => /(claude|codex|gemini) 의견/.test(p))).toBe(false);
  });
  it('의장이 실패하면 다른 AI가 결론을 낸다', async () => {
    const ctx = context(async (a, i) => { if (a === 'codex') throw new Error('한도 초과'); return script(a, i); });
    await meeting(ctx);
    expect(ctx.room.messages.at(-1)).toMatchObject({ from: 'claude', phase: 'conclusion' });
    expect(ctx.room.messages.some((m) => m.from === 'codex' && m.error)).toBe(true);
  });
  it('멈추면 이후 메시지를 올리지 않는다', async () => {
    const abort = new AbortController();
    const ctx = context(async (a, i) => { if (i.prompt.includes('다음 단계에서 보게')) abort.abort(); return script(a, i); }, room(), abort);
    await expect(meeting(ctx)).rejects.toThrow();
    expect(ctx.room.messages.filter((m) => m.phase === 'opinion')).toHaveLength(0);
  });
  it('부른 AI만 답한다', async () => {
    const ctx = context(script, room('@코덱스 이거 봐줘'));
    await chat(ctx);
    expect(ctx.room.messages.slice(1).map((m) => m.from)).toEqual(['codex']);
    expect(mentions('@클로드 @gemini')).toEqual(['claude', 'gemini']);
  });
  it('대화는 고른 AI가 답하고 회의에는 모두 참여한다', async () => {
    const one = { ...context(script), to: chatTarget('gemini', ['claude', 'gemini']) };
    await chat(one);
    expect(one.room.messages.slice(1).map((m) => m.from)).toEqual(['gemini']);
    expect(chatTarget('codex', ['claude', 'gemini'])).toEqual(['claude']);
    expect(chatTarget('all', ['claude', 'gemini'])).toEqual(['claude', 'gemini']);
    const all = { ...context(script), to: ['gemini' as const] };
    await meeting(all);
    expect(all.room.messages.filter((m) => m.phase === 'opinion')).toHaveLength(3);
  });
  it('연결된 AI만 참여하고 의장을 맡는다', async () => {
    const ctx = { ...context(script), agents: ['claude' as const, 'gemini' as const] };
    await meeting(ctx);
    expect(ctx.room.messages.some((m) => m.from === 'codex')).toBe(false);
    expect(ctx.room.messages.at(-1)).toMatchObject({ from: 'claude', phase: 'conclusion' });
  });
  it('새 분담표는 이미 시작한 작업을 지우지 않는다', () => {
    const t = (id: string, status: 'todo' | 'ready', dependsOn: string[] = []) => ({ id, title: id, assignee: 'claude' as const, detail: '', dependsOn, status });
    const r = replaceTodo([t('1', 'ready'), t('2', 'todo')], [t('1', 'todo'), t('2', 'todo', ['1'])]);
    expect(r.map((x) => [x.id, x.dependsOn])).toEqual([['1', []], ['3', []], ['4', ['3']]]);
  });
  it('JSON이 없으면 분담표를 비운다', () => expect(parseTasks('그냥 결론')).toEqual({ text: '그냥 결론', tasks: [] }));
});

describe('CLI 연결', () => {
  it('회의 명령은 항상 읽기 전용이다', () => {
    const i = { prompt: 'p', cwd: '.', attachments: [] };
    expect(agentCommand('claude', i).args).toContain('--restricted');
    expect(agentCommand('codex', i).args.join(' ')).toContain('-s read-only');
    expect(agentCommand('gemini', i).args.join(' ')).toMatch(/deny.*write_file\(\*\).*command\(\*\)/);
  });
  it('모델과 추론 강도를 넘긴다', () => {
    const i = (model: string, effort: string) => ({ prompt: 'p', cwd: '.', attachments: [], setting: { enabled: true, model, effort } });
    expect(agentCommand('claude', i('opus', 'high')).args.join(' ')).toContain('--model opus --effort high');
    expect(agentCommand('codex', i('gpt-6-sol', 'low')).args.join(' ')).toContain('-m gpt-6-sol --effort low');
    expect(agentCommand('gemini', i('gemini-helium', 'high')).args.join(' ')).toContain('--model gemini-helium-high');
    expect(parseAgyModels('Fetching…\ngemini-helium-high\tGemini Helium (High)\ngemini-helium-low\tGemini Helium (Low)')).toEqual([{ id: 'gemini-helium', name: 'Gemini Helium', efforts: ['low', 'high'] }]);
  });
  it('모델을 버전까지 보여주고 기본 모델의 이름을 찾는다', () => {
    const m = (value: string, resolvedModel: string, displayName: string, supportsEffort = true) => ({ value, resolvedModel, displayName, supportsEffort, supportedEffortLevels: ['low', 'high'] });
    const out = JSON.stringify({ type: 'control_response', response: { response: { models: [m('default', 'x-2', 'Default'), m('opus', 'x-2', 'Opus 5.6'), m('old', 'h', 'Haiku 4.5', false)] } } });
    expect(parseClaudeModels(`로그\n${out}`)).toEqual({ base: 'Opus 5.6', models: [{ id: 'opus', name: 'Opus 5.6', efforts: ['low', 'high'] }, { id: 'old', name: 'Haiku 4.5', efforts: [] }] });
    expect(parseAgyModels('gemini-4-hydrogen-low\tGemini Hydrogen (Low)\ngemini-3.7-flash-low\tGemini 3.7 Flash (Low)').map((x) => x.name)).toEqual(['Gemini 4 Hydrogen', 'Gemini 3.7 Flash']);
    const agy = 'Fetching…\ngemini-helium-high\tGemini Helium (High)\ngemini-4-hydrogen-low\tGemini Hydrogen (Low)';
    const log = (label: string) => `I1231 model_config_manager.go:568] Propagating selected model override to backend: label="${label}"`;
    expect(parseAgyBase(log('Gemini Helium (High)'), agy)).toEqual({ model: 'Gemini Helium', effort: 'high' });
    expect(parseAgyBase(log('Gemini Hydrogen (Low)'), agy)).toEqual({ model: 'Gemini 4 Hydrogen', effort: 'low' });
    expect(parseAgyBase(log('없는 모델 (High)'), agy)).toEqual({ model: '', effort: '' });
    expect(parseAgyBase('', agy)).toEqual({ model: '', effort: '' });
    expect(parseClaudeModels('')).toEqual({ base: '', models: [] });
    expect(parseCodexBase('{"id":3,"result":{"config":{"model":"g","model_reasoning_effort":"medium"}}}', [{ id: 'g', name: 'GPT', efforts: [] }])).toEqual({ model: 'GPT', effort: 'medium' });
  });
  it('작업 중에도 제미나이의 자체 쓰기는 막는다', () => {
    const args = agentCommand('gemini', { prompt: 'p', cwd: '.', attachments: [], work: true }).args.join(' ');
    expect(args).toMatch(/deny.*write_file\(\*\)/);
    expect(args).not.toContain('accept-edits');
  });
  it('응답을 꺼낸다', () => {
    expect(parseReply('claude', '{"type":"result","is_error":false,"result":"a"}')).toBe('a');
    expect(parseReply('codex', '로그\n{"type":"item.completed","item":{"type":"agent_message","text":"b"}}\n{"type":"turn.completed"}')).toBe('b');
    expect(parseReply('gemini', '{"event":"result","result":{"status":"SUCCESS","response":"c\\n"}}')).toBe('c');
    expect(() => parseReply('gemini', '')).toThrow();
  });
  it('한도를 남은 비율로 통일한다', () => {
    const claude = JSON.stringify({ result: 'x\n\nCurrent session: 23% used · 2h 30m of 5h · resets Dec 31, 6:10pm (Asia/Seoul)\nCurrent week (all models): 5% used · day 2 of 7 · resets Jan 6, 2027, 2pm (Asia/Seoul)\n' });
    expect(parseClaude(claude).map((w) => [w.label, w.remaining])).toEqual([['5시간', 77], ['주간', 95]]);
    expect(parseCodex('{"id":2,"result":{"rateLimits":{"primary":{"usedPercent":1,"windowDurationMins":300,"resetsAt":1798717181},"secondary":{"usedPercent":28,"windowDurationMins":10080,"resetsAt":1799219919}}}}').map((w) => [w.label, w.remaining])).toEqual([['5시간', 99], ['주간', 72]]);
    expect(parseGemini('Gemini Models\tWeekly Limit Remaining\t99%\t2027-01-01T08:51:15Z')[0]).toMatchObject({ label: '주간', remaining: 99 });
  });
});

describe('긴 대화', () => {
  const long = (n: number, size = 2000): Room => ({ ...room(), messages: [...Array.from({ length: n }, (_, i) => ({ id: `m${i}`, from: i % 2 ? 'claude' as const : 'user' as const, text: `${i}번 `.padEnd(size, '가'), at: i })), { id: 'now', from: 'user' as const, text: '지금 질문', at: n }] });
  it('짧으면 그대로 넘기고, 길면 앞부분만 요약한다', async () => {
    const seen: { prompt: string; plain?: boolean }[] = [];
    const ask: Ask = async (_a, i) => { seen.push(i); return i.plain ? '요약: 예산은 300만 원' : '답'; };
    const small = { ...context(ask, long(5)), to: ['claude' as const] };
    await chat(small);
    expect(seen).toHaveLength(1);
    seen.length = 0;
    const big = { ...context(ask, long(20)), to: ['claude' as const] };
    await chat(big);
    expect(seen.map((i) => !!i.plain)).toEqual([true, false]);
    expect(seen[1].prompt).toContain('예산은 300만 원');
    expect(seen[1].prompt).toContain('지금 질문');
    expect(seen[1].prompt).not.toContain('### 사용자\n0번');
    expect(seen[1].prompt).toContain('19번');
    expect(big.room.messages).toHaveLength(22);
    expect(talkSize(big.room)).toBeLessThan(SUMMARIZE_AT / 2);
    // 바로 다음 말에는 다시 요약하지 않는다
    big.room.messages.push({ id: 'next', from: 'user', text: '또 질문', at: 99 });
    seen.length = 0;
    await chat(big);
    expect(seen).toHaveLength(1);
  });
  it('다시 길어지면 앞 요약까지 합친다', async () => {
    const r = long(20);
    r.summary = { text: '옛 요약', upTo: 'm1' };
    const seen: string[] = [];
    await chat({ ...context(async (_a, i) => { if (i.plain) seen.push(i.prompt); return '새 요약'; }, r), to: ['claude'] });
    expect(seen[0]).toContain('옛 요약');
    expect(seen[0]).not.toContain('\n1번');
    expect(r.summary.text).toBe('새 요약');
  });
  it('요약이 실패하면 다른 AI가 하고, 다 실패해도 답한다', async () => {
    const r = long(20);
    const all = context(async (a, i) => { if (i.plain && a === 'claude') throw new Error('한도'); return i.plain ? `${a} 요약` : '답'; }, r);
    await chat({ ...all, to: ['claude', 'codex'] });
    expect(r.summary?.text).toBe('codex 요약');
    const none = long(40);
    await chat({ ...context(async (_a, i) => { if (i.plain) throw new Error('한도'); expect(i.prompt.length).toBeLessThan(62_000); return '답'; }, none), to: ['claude'] });
    expect(none.summary).toBeUndefined();
    expect(none.messages.at(-1)).toMatchObject({ from: 'claude', text: '답' });
  });
  it('요약할 게 거의 없으면 매번 요약하지 않는다', () => {
    const r = long(1, 100);
    r.messages.at(-1)!.text = '큰 글'.padEnd(40_000, '나');
    expect(toSummarize(r)).toEqual([]);
  });
  it('새로 올린 첨부만 붙이고 예전 것은 경로로 알려준다', async () => {
    const file = (id: string) => ({ id, name: id, path: `C:/${id}.png`, image: true });
    const r = room();
    r.messages = [{ id: '1', from: 'user', text: '옛날', at: 0, attachments: [file('old')] }, { id: '2', from: 'claude', text: '네', at: 1 }, { id: '3', from: 'user', text: '이건?', at: 2, attachments: [file('new')] }];
    let got: string[] = [];
    await chat({ ...context(async (_a, i) => { got = i.attachments.map((a) => a.id); expect(i.prompt).toContain('C:/old.png'); return '답'; }, r), to: ['claude'] });
    expect(got).toEqual(['new']);
    expect(transcript({ messages: r.messages, summary: { text: '요약', upTo: '2' } })).toContain('[앞서 올린 첨부: C:/old.png]');
    // 작업에는 회의를 연 메시지부터의 첨부를 붙인다
    const m = [...r.messages, { id: '5', from: 'system' as const, text: '의장', at: 4, phase: 'roles' as const }, { id: '6', from: 'user' as const, text: '승인', at: 5 }];
    expect(filesFrom(m, meetingStart(m)).map((a) => a.id)).toEqual(['new']);
  });
});

describe('다음 말 추천', () => {
  it('한 줄짜리만 다듬어 쓴다', () => {
    expect(cleanSuggestion(' "ㄱㄱ 다 넣어줘"\n')).toBe('ㄱㄱ 다 넣어줘');
    expect(cleanSuggestion('사용자: 커밋해줘')).toBe('커밋해줘');
    for (const bad of ['없음', '없음.', '', '설명입니다\n두 줄', '가'.repeat(81)]) expect(cleanSuggestion(bad)).toBe('');
  });
  it('가벼운 모델을 낮은 강도로 쓴다', () => {
    const info = { agent: 'claude' as const, installed: true, loggedIn: true, efforts: ['low', 'high'], base: { model: '', effort: '' }, models: [{ id: 'opus', name: 'Opus 5.6', efforts: ['low'] }, { id: 'haiku', name: 'Haiku 5.5', efforts: [] }] };
    const now = { enabled: true, model: 'opus', effort: 'high' };
    expect(lightSetting(info, now)).toMatchObject({ model: 'haiku', effort: '' });
    expect(lightSetting({ ...info, models: [info.models[0]] }, now)).toMatchObject({ model: 'opus', effort: 'low' });
  });
});

describe('받아쓰기 모델', () => {
  it('해시가 맞는 파일만 남기고 이미 있으면 다시 받지 않는다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aim-'));
    let hits = 0;
    const server = createServer((_q, r) => { hits++; r.end('hello'); }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const from = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    const good = [{ name: 'a/b.onnx', size: 5, sha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824' }];
    try {
      await expect(downloadVoice(dir, () => {}, undefined, [{ ...good[0], sha256: 'x' }], from)).rejects.toThrow('올바르지');
      await expect(downloadVoice(dir, () => {}, undefined, [{ ...good[0], size: 3 }], from)).rejects.toThrow('올바르지');
      expect(voiceReady(dir, good)).toBe(false);
      let p = 0;
      await downloadVoice(dir, (x) => { p = x; }, undefined, good, from);
      expect([p, voiceReady(dir, good), hits]).toEqual([1, true, 3]);
      await downloadVoice(dir, () => {}, undefined, good, from);
      expect(hits).toBe(3);
    } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('첫 화면 문구', () => {
  it('시간대에 맞게 나오고 바로 전 문구는 다시 나오지 않는다', () => {
    const all = (hour: number, last = '') => Array.from({ length: 100 }, (_, i) => greeting(last, hour, i / 100));
    expect(all(8)).toContain('좋은 아침이에요');
    expect(all(20)).not.toContain('좋은 아침이에요');
    expect(all(8, '좋은 아침이에요')).not.toContain('좋은 아침이에요');
    for (let h = 0; h < 24; h++) expect(all(h).every(Boolean)).toBe(true);
  });
});

describe('저장', () => {
  it('프로젝트를 빼도 대화가 남고, 그룹과 접기를 기억한다', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aim-'));
    dirs.push(dir);
    const s = new Store(dir);
    const p = s.addProject('C:\\시험\\가');
    const g = s.addGroup();
    s.setGroup(g.id, { name: ' 회사 ', collapsed: true });
    s.setProject(p.id, { groupId: g.id });
    expect(new Store(dir).state()).toMatchObject({ groups: [{ name: '회사', collapsed: true }], projects: [{ groupId: g.id }] });
    // 새로 쓰면 접힌 곳이 펴진다
    const r = s.createRoom(p.id);
    expect(s.state()).toMatchObject({ groups: [{ collapsed: false }] });
    s.hideProject(p.id);
    expect(new Store(dir).state()).toMatchObject({ projects: [], rooms: [] });
    expect(s.addProject('c:\\시험\\가').id).toBe(p.id);
    expect(s.state().rooms.map((x) => x.id)).toEqual([r.id]);
    s.removeGroup(g.id);
    expect(s.state().groups).toEqual([]);
    expect(s.state().projects[0].groupId).toBeUndefined();
    expect(() => s.setProject(p.id, { groupId: 'x' })).toThrow('그룹');
  });
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
  it('프로젝트와 그룹의 순서를 바꾸고 기억한다', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aim-'));
    dirs.push(dir);
    const s = new Store(dir);
    const [a, b, c] = ['가', '나', '다'].map((n) => s.addProject(`C:\\순서\\${n}`));
    const top = () => { const t = new Store(dir).state(); return t.top.map((id) => [...t.groups, ...t.projects].find((x) => x.id === id)!.name).join(''); };
    const inside = (id: string) => new Store(dir).state().projects.filter((p) => p.groupId === id).map((p) => p.name).join('');
    s.moveItem(c.id, a.id, false);
    expect(top()).toBe('다가나');
    s.moveItem(c.id, b.id, true);
    s.moveItem(a.id, a.id, true);
    expect(top()).toBe('가나다');
    const [g, h] = [s.addGroup(), s.addGroup(b.id)];
    s.setGroup(g.id, { name: 'G' });
    s.setGroup(h.id, { name: 'H' });
    // 새 그룹은 맨 위, 프로젝트로 만든 그룹은 그 자리
    expect(top()).toBe('G가H다');
    expect(inside(h.id)).toBe('나');
    // 폴더가 그룹 위로, 그룹이 폴더 아래로 간다
    s.moveItem(c.id, g.id, false);
    s.moveItem(g.id, h.id, true);
    expect(top()).toBe('다가HG');
    // 그룹 안의 원하는 자리로 들어가고 나온다
    s.moveItem(a.id, b.id, false);
    expect(inside(h.id)).toBe('가나');
    expect(top()).toBe('다HG');
    s.setProject(a.id, { groupId: null });
    expect(top()).toBe('다H가G');
    s.moveItem(b.id, null, true);
    expect(top()).toBe('다H가G나');
    s.moveItem(h.id, a.id, true);
    s.setProject(a.id, { groupId: h.id });
    s.setProject(b.id, { groupId: h.id });
    s.removeGroup(h.id);
    expect(top()).toBe('다가나G');
    expect(() => s.moveItem(a.id, 'x', true)).toThrow('그룹');
  });
  it('다시 열어도 대화가 남고 첨부는 방 폴더 안에만 저장된다', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aim-'));
    dirs.push(dir);
    const s = new Store(dir);
    const r = s.createRoom(null);
    r.messages.push({ id: '1', from: 'user', text: '안녕', at: 0 });
    s.saveRoom(r);
    const [a] = s.attach(r.id, [{ name: '..\\..\\나쁜 이름.png', data: new Uint8Array([1, 2]).buffer }]);
    expect(a.path.startsWith(s.attachmentDir(r.id))).toBe(true);
    expect(a.image).toBe(true);
    expect(new Store(dir).room(r.id).messages[0].text).toBe('안녕');
    expect(readFileSync(s.saveMinutes(r), 'utf8')).toContain('안녕');
  });
});

describe('업데이트', () => {
  it('버전을 숫자로 비교한다', () => {
    expect([versionOf('2.1.358 (Claude Code)'), versionOf('codex-cli 0.180.0'), versionOf('없음')]).toEqual(['2.1.358', '0.180.0', '']);
    expect([newer('0.180.0', '0.99.9'), newer('1.6.7', '1.6.7'), newer('1.6.7', '1.6.10'), newer('2.0.0', '1.9.9')]).toEqual([true, false, false, true]);
  });
});

describe('대화 목록', () => {
  it('자정을 기준으로 날짜별로 묶고 빈 묶음은 뺀다', () => {
    const at = (d: number, h: number) => ({ id: `${d}-${h}`, title: '', projectId: null, createdAt: 0, updatedAt: new Date(2026, 0, d, h).getTime() });
    const got = byDay([at(20, 9), at(20, 0), at(19, 23), at(14, 0), at(13, 23)], new Date(2026, 0, 20, 10));
    expect(got.map(([l, r]) => [l, r.map((x) => x.id)])).toEqual([['오늘', ['20-9', '20-0']], ['어제', ['19-23']], ['지난 7일', ['14-0']], ['그 이전', ['13-23']]]);
    expect(byDay([at(13, 1)], new Date(2026, 0, 20)).map(([l]) => l)).toEqual(['그 이전']);
  });
});
