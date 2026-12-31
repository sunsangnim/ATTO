import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { askApi, cleanUrl, collect, listModels, readTool } from '../src/core/api';
import { mentions } from '../src/core/meeting';
import { Store } from '../src/core/store';
import { lightSetting } from '../src/core/suggest';
import { inside, type ToolOptions } from '../src/core/tools';
import { AGENTS, AGENT_NAME, registerAgents } from '../src/core/types';

let dir: string;
let cwd: string;
let server: Server;
let url: string;
let seen: any[];
let reply: (body: any, n: number) => { status?: number; json?: unknown; sse?: unknown[] };
const say = (content: string) => ({ sse: [{ choices: [{ delta: { content } }] }] });
const use = (name: string, args: object) => { const s = JSON.stringify(args); return { sse: [
  { choices: [{ delta: { reasoning_content: '생각', tool_calls: [{ index: 0, id: 'c1', function: { name, arguments: '' } }] } }] },
  { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: s.slice(0, 5) } }] } }] },
  { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: s.slice(5) } }] } }] },
] }; };

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'atto-api-'));
  cwd = join(dir, 'p');
  mkdirSync(join(cwd, 'src'), { recursive: true });
  writeFileSync(join(cwd, 'src/a.txt'), '첫 줄\nHello 세계\n');
  writeFileSync(join(cwd, '.env'), 'TOKEN=hello');
  writeFileSync(join(dir, 'outside.txt'), 'hello');
  server = createServer((req, res) => {
    let text = '';
    req.on('data', (d) => { text += d; }).on('end', () => {
      if (req.url === '/v1/models') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ data: [{ id: 'b/big:free' }, { id: 'a' }, { id: 'nomic-embed' }] })); return; }
      if (req.url !== '/v1/chat/completions') { res.statusCode = 404; res.end('no'); return; }
      const body = JSON.parse(text);
      seen.push({ ...body, auth: req.headers.authorization });
      const r = reply(body, seen.length);
      res.statusCode = r.status ?? 200;
      res.setHeader('content-type', r.sse ? 'text/event-stream' : 'application/json');
      // 글자 중간에서 끊겨 와도 읽어야 한다
      const out = Buffer.from(r.sse ? [...r.sse.map((x) => `data: ${JSON.stringify(x)}\n\n`), 'data: [DONE]\n\n'].join('') : JSON.stringify(r.json));
      res.write(out.subarray(0, 41));
      setTimeout(() => res.end(out.subarray(41)), 10);
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
beforeEach(() => { seen = []; });
afterAll(() => { registerAgents([]); server.close(); rmSync(dir, { recursive: true, force: true }); });

const ask = (p: object = {}, room?: ToolOptions) => askApi({ url, key: 'sk-비밀아님'.replace(/[^\x20-\x7e]/g, 'x') }, { prompt: '질문', cwd, attachments: [], setting: { enabled: true, model: 'a', effort: '' }, ...p }, room);
const room = (allow: boolean, work = true): ToolOptions => ({ roomId: 'r', agent: 'ai-1', cwd, work, commands: true, servers: [], signal: new AbortController().signal, dir, runtime: { command: 'node', env: {} }, gate: async () => ({ allow }) });

describe('API로 연결한 AI', () => {
  it('모델 목록을 받고 대화용이 아닌 것은 뺀다', async () => {
    expect(await listModels({ url, key: '' })).toEqual(['a', 'b/big:free']);
    expect(await listModels({ url: url.replace('/v1', '/none'), key: '' })).toEqual([]);
  });
  it('조각난 글을 모으고 생각은 뺀다', async () => {
    reply = () => ({ sse: ['<think>음', '</think>', '안녕', '하세요'].map((content) => ({ choices: [{ delta: { content } }] })) });
    expect(await ask()).toBe('안녕하세요');
    reply = () => say('생각만</think>답');
    expect(await ask()).toBe('답');
    expect(seen[0]).toMatchObject({ model: 'a', stream: true, auth: expect.stringMatching(/^Bearer sk-/) });
  });
  it('파일을 읽고 이어서 답한다', async () => {
    reply = (_b, n) => (n === 1 ? use('read_file', { path: 'src/a.txt' }) : say('읽었어요'));
    expect(await ask()).toBe('읽었어요');
    expect(seen[1].messages[1]).toMatchObject({ role: 'assistant', reasoning_content: '생각' });
    expect(seen[1].messages[2]).toMatchObject({ role: 'tool', tool_call_id: 'c1', content: expect.stringContaining('2\tHello 세계') });
  });
  it('대화 중에는 쓰지 못하고, 작업 중에는 폴더 안에만 쓴다', async () => {
    reply = (_b, n) => (n === 1 ? use('write_file', { path: 'new.txt', content: '내용' }) : say('끝'));
    await ask();
    expect(seen[1].messages[2].content).toContain('없는 도구');
    seen = [];
    await ask({ work: true }, room(true));
    expect(readFileSync(join(cwd, 'new.txt'), 'utf8')).toBe('내용');
    seen = [];
    reply = (_b, n) => (n === 1 ? use('write_file', { path: '../bad.txt', content: '' }) : say('끝'));
    await ask({ work: true }, room(true));
    expect(seen[1].messages[2].content).toContain('작업 폴더 밖');
  });
  it('명령은 승인해야 돈다', async () => {
    reply = (_b, n) => (n === 1 ? use('run_command', { command: 'echo x > no.txt' }) : say('끝'));
    await ask({}, room(false, false));
    expect(seen[1].messages[2].content).toContain('거부');
    expect(() => readFileSync(join(cwd, 'no.txt'))).toThrow();
  });
  it('도구나 그림을 못 받는 모델이면 빼고 다시 묻는다', async () => {
    const png = join(dir, 'x.png');
    writeFileSync(png, 'x');
    reply = (b) => (b.tools ? { status: 400, json: { error: { message: 'a does not support tools' } } } : Array.isArray(b.messages[0].content) ? { status: 400, json: { error: { message: 'bad input' } } } : say('답'));
    expect(await ask({ attachments: [{ id: '1', name: 'x.png', path: png, image: true }] })).toBe('답');
    expect(seen.at(-1).messages[0].content).toContain('보지 못했다고');
    await expect(ask({ work: true }, room(true))).rejects.toThrow('작업을 맡을 수 없어요');
  });
  it('오류를 알리되 키는 가린다', async () => {
    reply = (b) => ({ status: 401, json: { error: { message: `bad key ${seen[0].auth.slice(7)}` } } });
    const e = await ask().catch((x) => x as Error);
    expect((e as Error).message).toContain('API 키를 확인');
    expect((e as Error).message).not.toContain('sk-');
    seen = [];
    reply = () => ({ sse: [{ error: { message: `${'가'.repeat(290)} ${seen[0].auth.slice(7)}` } }] });
    expect((await ask().catch((x) => x as Error) as Error).message).not.toContain('sk-');
    await expect(listModels({ url: 'http://127.0.0.1:1/v1', key: '' })).rejects.toThrow('연결하지 못했어요');
  });
  it('멈추면 바로 끝난다', async () => {
    const abort = new AbortController();
    reply = () => { abort.abort(); return say('늦은 답'); };
    await expect(ask({ signal: abort.signal })).rejects.toThrow('중단했어요');
  });
  it('번호 없는 도구 호출도 나눈다', () => {
    const { said, add } = collect();
    for (const index of [4294967294, -1, 1.5, '__proto__']) expect(() => collect().add({ choices: [{ delta: { tool_calls: [{ index, function: { name: 'a' } }] } }] })).toThrow('도구 호출');
    add({ choices: [{ delta: { tool_calls: [{ id: 'x', function: { name: 'a', arguments: '{}' } }] } }] });
    add({ choices: [{ delta: { tool_calls: [{ id: 'y', function: { name: 'b', arguments: {} } }] } }] });
    expect(said.tool_calls.map((t) => [t.id, t.function.name, t.function.arguments])).toEqual([['x', 'a', '{}'], ['y', 'b', '{}']]);
  });
  it('폴더 밖과 비밀 파일은 읽지 않는다', () => {
    mkdirSync(join(cwd, '.git'));
    writeFileSync(join(cwd, '.git/config'), 'url = https://TOKEN@github.com');
    writeFileSync(join(cwd, '.git-credentials'), 'x');
    for (const path of ['.git-credentials']) expect(() => readTool([cwd], 'read_file', { path }), path).toThrow('읽지 않아요');
    for (const path of ['.git/config', '.GIT/config', 'git~1/config', '.git::$INDEX_ALLOCATION/config', '.git./config', '.env::$DATA', '.env.', 'src/a.txt:x']) expect(() => readTool([cwd], 'read_file', { path }), path).toThrow('읽을 수 없는');
    expect(() => readTool([cwd], 'search_files', { path: '.git', text: 'token' })).toThrow('.git 안');
    symlinkSync(dir, join(cwd, 'link'), 'junction');
    for (const path of ['../outside.txt', 'link/outside.txt', join(dir, 'outside.txt'), '.env']) expect(() => readTool([cwd], 'read_file', { path }), path).toThrow();
    // 없는 경로라고 하면 이미 그 서버에 접속해 본 것이다
    for (const path of ['\\\\127.0.0.1\\no-share\\x', '//127.0.0.1/no-share/x', '\\\\?\\UNC\\127.0.0.1\\no\\x', '\\\\.\\pipe\\x']) {
      expect(() => readTool([cwd], 'read_file', { path }), path).toThrow('현재 폴더 밖');
      expect(() => inside(cwd, path), path).toThrow('작업 폴더 밖');
    }
    expect(readTool([cwd, dir], 'read_file', { path: join(dir, 'outside.txt') })).toContain('hello');
    expect(readTool([cwd], 'search_files', { text: 'hello' })).toBe('src/a.txt:2: Hello 세계');
    expect(readTool([cwd], 'list_files', {})).toContain('src/a.txt');
  });
  it('키가 암호화 없이 인터넷으로 나가지 않게 한다', () => {
    for (const h of ['api.example.com', '10.evil.com', '192.168.evil.com', 'localhost.evil.com', 'localhostevil.com', '8.8.8.8']) expect(() => cleanUrl(`http://${h}/v1`, 'k'), h).toThrow('https');
    for (const h of ['localhost:1234', '127.0.0.1', '[::1]:1', 'nas', 'nas.local', '10.0.0.2', '100.100.1.1']) expect(cleanUrl(`http://${h}/v1`, 'k')).toContain(h);
    expect(() => cleanUrl('file:///c:/x', '')).toThrow();
    expect(cleanUrl(' http://192.168.0.5:11434/v1/ ', 'k')).toBe('http://192.168.0.5:11434/v1');
    expect(cleanUrl('https://a.b/v1/chat/completions', 'k')).toBe('https://a.b/v1');
  });
});

describe('AI 추가와 빼기', () => {
  it('이름으로 부르고, 빼도 지난 이름은 남고, 다시 추가하면 이어진다', () => {
    const root = join(dir, 'data');
    const s = new Store(root);
    const a = s.addAgent({ name: '그록', url: 'https://x/v1', key: '암호', model: 'g/1' });
    const b = s.addAgent({ name: '그록 미니', url: 'https://x/v1', model: 'g/2' });
    expect(AGENTS).toEqual(['claude', 'codex', 'gemini', a.id, b.id]);
    expect(mentions('@그록 미니 어때')).toEqual([b.id]);
    expect(mentions('@그록은 @클로드')).toEqual(['claude', a.id]);
    expect(() => s.addAgent({ name: '클로드', url: 'https://x', model: 'm' })).toThrow('이미');
    expect(JSON.stringify(s.state())).not.toContain('암호');
    s.removeAgent(a.id);
    expect(readFileSync(join(root, 'settings.json'), 'utf8')).not.toContain('암호');
    const again = new Store(root);
    expect(AGENTS).toEqual(['claude', 'codex', 'gemini', b.id]);
    expect(AGENT_NAME[a.id]).toBe('그록');
    expect(again.agents[b.id].model).toBe('g/2');
    expect(again.addAgent({ name: '그록', url: 'https://x/v1', model: 'm' }).id).toBe(a.id);
  });
  it('추천에 고르지 않은 유료 모델을 쓰지 않는다', () => {
    const now = { enabled: true, model: 'big', effort: '' };
    expect(lightSetting({ agent: 'ai-1', installed: true, loggedIn: true, models: [{ id: 'x-mini', name: 'x-mini', efforts: [] }], efforts: [], base: { model: '', effort: '' } }, now)).toBe(now);
  });
});
