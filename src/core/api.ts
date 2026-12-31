import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isIP } from 'node:net';
import { join, relative, resolve } from 'node:path';
import type { AskInput } from './agents';
import { isRisky } from './git';
import { callTool, cut, definitions, schema, sneaky, str, within, type ToolOptions } from './tools';

/** OpenAI 호환 API로 연결한 AI. 올라마, LM Studio, 오픈라우터, 그록, 딥시크 등이 이 형식을 쓴다 */
export interface Api { url: string; key: string }
interface Call { id: string; type: 'function'; function: { name: string; arguments: string } }
interface Said { content: string; tool_calls: Call[]; /** 추론 모델은 도구를 쓴 뒤 자기 생각을 돌려받아야 이어간다 */ extra: Record<string, unknown> }

const MAX_TURNS = 80;
const MAX_IMAGE = 10 * 1024 * 1024;
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

class ApiError extends Error { constructor(readonly status: number, message: string) { super(message); } }

/** 이 컴퓨터나 같은 공유기 안의 주소 */
const isNear = (host: string) => host === 'localhost' || host === '[::1]' || host.endsWith('.local') || !/[.:]/.test(host) || (isIP(host) === 4 && /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(host));

/** 주소를 다듬는다. 키가 암호화 없이 인터넷으로 나가는 주소는 거부한다 */
export function cleanUrl(text: string, key: string): string {
  let u: URL;
  try { u = new URL(text.trim()); } catch { throw new Error('주소를 확인해 주세요. 예: http://localhost:11434/v1'); }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.search || u.hash) throw new Error('http나 https로 시작하는 주소만 쓸 수 있어요');
  if (u.protocol === 'http:' && key && !isNear(u.hostname)) throw new Error('키를 보내려면 https 주소여야 해요');
  return u.href.replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/, '');
}

/** 오류 글에 키가 섞여 오면 가린다. 잘린 키가 남지 않게 줄이기 전에 부른다 */
const hide = (api: Api, s: string) => (api.key ? s.replaceAll(api.key, '…') : s);

async function request(api: Api, path: string, init: RequestInit): Promise<Response> {
  let r: Response;
  try {
    r = await fetch(api.url + path, { ...init, headers: { 'content-type': 'application/json', ...(api.key ? { authorization: `Bearer ${api.key}` } : {}) } });
  } catch (e) {
    if (init.signal?.aborted) throw e;
    throw new Error('서버에 연결하지 못했어요. 주소가 맞는지, 켜져 있는지 확인해 주세요');
  }
  if (r.ok) return r;
  const body = await r.text().catch(() => '');
  let why = '';
  try { const j = JSON.parse(body); why = String(j.error?.message ?? j.message ?? j.detail ?? (typeof j.error === 'string' ? j.error : '')); } catch { /* 글이 아니면 상태만 알린다 */ }
  const head = r.status === 401 || r.status === 403 ? 'API 키를 확인해 주세요' : r.status === 429 ? '한도를 넘었거나 요청이 너무 많아요' : `서버가 거절했어요 (${r.status})`;
  throw new ApiError(r.status, why ? `${head}: ${hide(api, why).slice(0, 300)}` : head);
}

/** 쓸 수 있는 모델. 목록을 주지 않는 서버면 빈 배열이다 */
export async function listModels(api: Api): Promise<string[]> {
  try {
    const j: any = await (await request(api, '/models', { signal: AbortSignal.timeout(15_000) })).json();
    const list: any[] = Array.isArray(j) ? j : j.data ?? j.models ?? [];
    return list.map((m) => String(m.id ?? m.name ?? '')).filter((id) => id && !/embed|whisper|tts|rerank|moderation/i.test(id)).sort();
  } catch (e) {
    if (e instanceof ApiError && [404, 405].includes(e.status)) return [];
    if ((e as Error).name === 'TimeoutError') throw new Error('서버가 답하지 않아요');
    if (e instanceof SyntaxError) throw new Error('OpenAI 호환 API 주소가 아니에요. 보통 /v1로 끝나요');
    throw e;
  }
}

/** 스트리밍 조각을 한 메시지로 모은다 */
export function collect() {
  const said: Said = { content: '', tool_calls: [], extra: {} };
  const add = (j: any) => {
    if (j.error) throw new Error(String(j.error.message ?? j.error));
    const d = j.choices?.[0]?.delta ?? j.choices?.[0]?.message;
    if (!d) return;
    if (typeof d.content === 'string') said.content += d.content;
    for (const k of ['reasoning_content', 'reasoning_details']) {
      if (typeof d[k] === 'string') said.extra[k] = String(said.extra[k] ?? '') + d[k];
      else if (Array.isArray(d[k])) said.extra[k] = [...((said.extra[k] as unknown[]) ?? []), ...d[k]];
    }
    (d.tool_calls ?? []).forEach((t: any, i: number) => {
      // 번호를 안 주는 서버는 id가 새로 올 때마다 다른 호출이다
      const at = t.index ?? (t.id ? (said.tool_calls.findIndex((x) => x?.id === t.id) + 1 || said.tool_calls.length + 1) - 1 : Math.max(0, said.tool_calls.length - 1, i));
      if (!Number.isInteger(at) || at < 0 || at >= MAX_CALLS) throw new Error('도구 호출을 읽지 못했어요');
      const now = said.tool_calls[at];
      const args = typeof t.function?.arguments === 'object' ? JSON.stringify(t.function.arguments) : t.function?.arguments ?? '';
      said.tool_calls[at] = { ...now, ...t, index: undefined, id: t.id || now?.id || `call_${at}`, type: 'function', function: { name: t.function?.name || now?.function.name || '', arguments: (now?.function.arguments ?? '') + args } } as Call;
    });
  };
  return { said, add };
}

const MAX_CALLS = 128;

async function complete(api: Api, body: object, signal: AbortSignal): Promise<Said> {
  const r = await request(api, '/chat/completions', { method: 'POST', signal, body: JSON.stringify({ ...body, stream: true }) });
  const { said, add } = collect();
  if (!r.headers.get('content-type')?.includes('event-stream')) add(await r.json());
  else {
    let buffer = '';
    const take = (line: string) => { const s = line.startsWith('data:') && line.slice(5).trim(); if (s && s !== '[DONE]') add(JSON.parse(s)); };
    for await (const part of r.body!.pipeThrough(new TextDecoderStream())) {
      const lines = (buffer + part).split(/\r?\n/);
      buffer = lines.pop()!;
      lines.forEach(take);
    }
    take(buffer);
  }
  said.tool_calls = said.tool_calls.filter((t) => t?.function.name);
  return said;
}

// ---- 읽기 도구 ----
const SKIP = new Set(['.git', 'node_modules', 'dist', 'out', 'build', '.next', '.venv', '__pycache__', 'target']);
const MAX_READ = 2 * 1024 * 1024;
const READERS = [
  { name: 'read_file', description: '텍스트 파일을 줄 번호와 함께 읽는다. 길면 from을 바꿔 이어서 읽는다.', inputSchema: { ...schema({ path: str('현재 폴더 기준 경로나 첨부 파일의 전체 경로'), from: { type: 'integer', description: '시작 줄. 기본 1' } }), required: ['path'] } },
  { name: 'list_files', description: '폴더 안의 파일을 하위 폴더까지 보여준다.', inputSchema: { ...schema({ path: str('현재 폴더 기준 경로. 기본은 현재 폴더') }), required: [] } },
  { name: 'search_files', description: '파일 내용에서 글자를 찾는다. 대소문자를 가리지 않는다.', inputSchema: { ...schema({ text: str('찾을 글자'), path: str('찾을 폴더. 기본은 현재 폴더') }), required: ['text'] } },
];

/** 대상 폴더와 첨부 폴더 안만 읽는다. 링크로 바깥을 가리키는 경로와 비밀 파일은 거부한다 */
export function readable(roots: string[], path: string): string {
  const target = resolve(roots[0], path);
  const near = roots.map((r) => resolve(r)).filter((r) => within(r, target));
  if (!near.length) throw new Error('현재 폴더 밖은 읽을 수 없어요');
  // .git/config의 원격 주소에 토큰이 들어 있기도 하다. 다른 이름으로 돌려 부르는 것도 막는다
  if (near.every((r) => sneaky(relative(r, target)))) throw new Error('.git 안이거나 읽을 수 없는 경로예요');
  if (!existsSync(target)) throw new Error('없는 경로예요');
  const real = realpathSync.native(target);
  const ok = roots.filter((r) => existsSync(r)).some((r) => within(realpathSync.native(r), real));
  if (!ok) throw new Error('현재 폴더 밖은 읽을 수 없어요');
  if (roots.filter((r) => existsSync(r)).map((r) => realpathSync.native(r)).filter((r) => within(r, real)).every((r) => sneaky(relative(r, real)))) throw new Error('.git 안이거나 읽을 수 없는 경로예요');
  if (isRisky(real.replaceAll('\\', '/'))) throw new Error('비밀 파일로 보여서 읽지 않아요');
  return real;
}

function* walk(dir: string, left = { files: 20_000 }): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (left.files <= 0) return;
    const path = join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP.has(e.name)) yield* walk(path, left); } else if (e.isFile()) { left.files--; yield path; }
  }
}

export function readTool(roots: string[], name: string, a: Record<string, any>): string {
  const root = readable(roots, String(a.path || '.'));
  if (name === 'read_file') {
    const s = statSync(root);
    if (!s.isFile()) throw new Error('파일이 아니에요');
    if (s.size > MAX_READ) throw new Error('2MB가 넘는 파일은 읽을 수 없어요');
    const data = readFileSync(root);
    if (data.includes(0)) throw new Error('글로 된 파일이 아니에요');
    const lines = data.toString('utf8').split(/\r?\n/);
    const from = Math.max(1, Math.floor(Number(a.from) || 1));
    let text = '';
    let at = from;
    for (; at <= lines.length && text.length < 28_000; at++) text += `${at}\t${lines[at - 1].slice(0, 2000)}\n`;
    return text + (at <= lines.length ? `(전체 ${lines.length}줄. from=${at}부터 이어서 읽어)` : '');
  }
  if (!statSync(root).isDirectory()) throw new Error('폴더가 아니에요');
  const show = (p: string) => relative(root, p).replaceAll('\\', '/');
  const found: string[] = [];
  if (name === 'list_files') {
    for (const p of walk(root)) { found.push(show(p)); if (found.length >= 1000) { found.push('…(더 있음. 하위 폴더를 골라서 다시 봐)'); break; } }
    return found.join('\n') || '파일이 없어요';
  }
  const word = String(a.text ?? '').toLowerCase();
  if (!word) throw new Error('찾을 글자가 비어 있어요');
  for (const p of walk(root)) {
    if (isRisky(p.replaceAll('\\', '/')) || statSync(p).size > MAX_READ) continue;
    const data = readFileSync(p);
    if (data.includes(0)) continue;
    data.toString('utf8').split(/\r?\n/).forEach((l, i) => { if (found.length < 200 && l.toLowerCase().includes(word)) found.push(`${show(p)}:${i + 1}: ${l.trim().slice(0, 200)}`); });
    if (found.length >= 200) break;
  }
  return found.join('\n') || '찾지 못했어요';
}

/** 생각을 본문에 섞어 보내는 모델이 있다. 여는 표시 없이 닫는 표시만 오기도 한다 */
const noThink = (s: string) => s.replace(/^(?:\s*<think>|(?![\s\S]*<think>))[\s\S]*?<\/think>/, '').trim();

/** CLI 없이 앱이 직접 도구를 돌려 가며 답을 받는다. 승인 규칙은 다른 AI와 같다 */
export async function askApi(api: Api, input: AskInput, room?: ToolOptions): Promise<string> {
  const limit = AbortSignal.timeout((room ? 180 : 10) * 60_000);
  const signal = input.signal ? AbortSignal.any([input.signal, limit]) : limit;
  const roots = [input.cwd, ...(input.attachmentDir ? [input.attachmentDir] : [])];
  let tools = input.plain ? [] : [...READERS, ...(room ? definitions(room) : [])].map((d) => ({ type: 'function', function: { name: d.name, description: d.description, parameters: d.inputSchema } }));
  const images = input.attachments.filter((f) => f.image).flatMap((f) => {
    const mime = MIME[f.path.split('.').at(-1)!.toLowerCase()];
    return mime && existsSync(f.path) && statSync(f.path).size <= MAX_IMAGE ? [{ type: 'image_url', image_url: { url: `data:${mime};base64,${readFileSync(f.path).toString('base64')}` } }] : [];
  });
  const messages: any[] = [{ role: 'user', content: images.length ? [{ type: 'text', text: input.prompt }, ...images] : input.prompt }];
  let blind = !images.length;
  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      let said: Said;
      try {
        said = await complete(api, { model: input.setting?.model, messages, ...(tools.length ? { tools } : {}) }, signal);
      } catch (e) {
        // 도구나 그림을 못 받는 모델이면 빼고 다시 묻는다
        if (turn || !(e instanceof ApiError) || [401, 402, 403, 429].includes(e.status) || e.status >= 500 && !/tool|image|vision/i.test(e.message)) throw e;
        if (tools.length && /tool|function/i.test(e.message)) {
          if (input.work) throw new Error('이 모델은 도구를 쓸 수 없어서 작업을 맡을 수 없어요. 다른 모델을 골라 주세요');
          tools = [];
        } else if (!blind) {
          blind = true;
          messages[0].content = `${input.prompt}\n\n(이 모델은 그림을 볼 수 없어. 첨부한 그림은 보지 못했다고 밝혀.)`;
        } else throw e;
        turn--;
        continue;
      }
      if (!said.tool_calls.length) {
        const text = noThink(said.content);
        if (!text) throw new Error('빈 답이 왔어요');
        return text;
      }
      messages.push({ role: 'assistant', content: said.content || null, ...said.extra, tool_calls: said.tool_calls });
      for (const c of said.tool_calls) {
        signal.throwIfAborted();
        let result: string;
        try {
          const { name } = c.function;
          const args = JSON.parse(c.function.arguments || '{}') ?? {};
          if (READERS.some((d) => d.name === name) && !input.plain) result = cut(readTool(roots, name, args));
          else if (room) { const r = await callTool(room, name, args); result = typeof r === 'string' ? r : r.text; } else throw new Error('없는 도구예요');
        } catch (e) { result = `오류: ${(e as Error).message}`; }
        messages.push({ role: 'tool', tool_call_id: c.id, content: result });
      }
    }
    throw new Error('도구를 너무 많이 써서 멈췄어요');
  } catch (e) {
    if (input.signal?.aborted) throw new Error('중단했어요');
    if (limit.aborted) throw new Error('응답 시간이 초과됐어요');
    if (e instanceof ApiError) throw e;
    throw new Error(hide(api, (e as Error).message).slice(0, 300));
  }
}
