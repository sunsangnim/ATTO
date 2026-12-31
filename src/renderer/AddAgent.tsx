import { Bot, Info, KeyRound, Link, Plus, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Btn, Mark } from './Btn';

/** 자주 쓰는 곳. 목록에 없어도 OpenAI 호환 주소면 직접 적어서 쓴다 */
const PLACES = [
  { name: 'Ollama', url: 'http://localhost:11434/v1' },
  { name: 'LM Studio', url: 'http://localhost:1234/v1' },
  { name: 'OpenRouter', url: 'https://openrouter.ai/api/v1' },
  { name: 'OpenAI', url: 'https://api.openai.com/v1' },
  { name: 'Grok', url: 'https://api.x.ai/v1' },
  { name: 'DeepSeek', url: 'https://api.deepseek.com/v1' },
  { name: 'Mistral', url: 'https://api.mistral.ai/v1' },
  { name: 'Groq', url: 'https://api.groq.com/openai/v1' },
];
const EMPTY = { name: '', url: '', key: '', model: '' };

/** 다른 AI를 추가한다. 주소와 키로 모델 목록을 받은 뒤 모델을 골라 추가한다 */
export function AddAgent({ attempt, onAdded }: { attempt: (fn: () => Promise<unknown>) => Promise<boolean>; onAdded: () => Promise<void> }) {
  const [form, setForm] = useState(EMPTY);
  /** null이면 아직 연결 전, 비었으면 목록을 안 주는 서버 */
  const [models, setModels] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const change = (p: Partial<typeof EMPTY>) => { setForm({ ...form, ...p }); if (p.url !== undefined || p.key !== undefined) setModels(null); };
  const submit = async () => {
    setBusy(true);
    await attempt(async () => {
      if (!models) {
        const list = await window.api.apiModels(form.url, form.key);
        setModels(list);
        setForm((f) => ({ ...f, model: list.length === 1 ? list[0] : '' }));
      } else {
        await window.api.addAgent(form);
        setForm(EMPTY);
        setModels(null);
        await onAdded();
      }
    });
    setBusy(false);
  };
  const label = models ? (busy ? '답을 받아 보는 중' : '확인하고 추가') : busy ? '연결하는 중' : '연결해서 모델 보기';
  return (
    <>
      <h3><Bot size={16} aria-label="다른 AI" />다른 AI<Mark icon={Info} label="OpenAI 호환 API면 다 연결돼요. 대화와 AI가 읽은 파일이 그 서버로 가고, 유료 API는 쓴 만큼 요금이 나와요. 키는 이 컴퓨터에 암호화해서 저장해요" /></h3>
      <form className="row wrap" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="places" role="group" aria-label="자주 쓰는 곳">{PLACES.map((p) => <button key={p.name} type="button" disabled={busy} aria-pressed={form.url === p.url} onClick={() => { setForm({ ...EMPTY, ...p }); setModels(null); }}>{p.name}</button>)}</div>
        <input required disabled={busy} aria-label="AI 이름" placeholder="이름" maxLength={30} value={form.name} onChange={(e) => change({ name: e.target.value })} />
        <input required disabled={busy} className="wide" aria-label="API 주소" placeholder="https://…/v1" value={form.url} onChange={(e) => change({ url: e.target.value })} />
        <label title="API 키 · 내 컴퓨터에서 도는 AI는 비워 두세요"><KeyRound size={16} aria-hidden /><input disabled={busy} type="password" autoComplete="off" aria-label="API 키" placeholder="API 키" value={form.key} onChange={(e) => change({ key: e.target.value })} /></label>
        {models && <><input required disabled={busy} className="wide" list="api-models" aria-label="모델" placeholder={models.length ? `모델 고르기 (${models.length}개)` : '모델 이름'} value={form.model} onChange={(e) => change({ model: e.target.value })} /><datalist id="api-models">{models.map((m) => <option key={m} value={m} />)}</datalist></>}
        <Btn icon={busy ? RefreshCw : models ? Plus : Link} type="submit" size={16} className={`primary ${busy ? 'spin' : ''}`} disabled={busy} label={label} />
      </form>
    </>
  );
}
