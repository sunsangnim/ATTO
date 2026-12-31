import { Download, LoaderCircle, Mic as MicIcon, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { VoiceStatus } from '../core/types';
import { Btn } from './Btn';

const RATE = 16_000;
const MAX_MS = 5 * 60_000;

/** 말한 것을 글로 바꿔 onText로 넘긴다. 다시 누르면 끝내고, Esc를 누르면 버린다 */
export function Mic({ onText, onError }: { onText: (text: string) => void; onError: (e: string) => void }) {
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [state, setState] = useState<'idle' | 'ask' | 'starting' | 'recording' | 'working'>('idle');
  const [seconds, setSeconds] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const drop = useRef(false);
  const alive = useRef(true);
  const box = useRef<HTMLDivElement>(null);
  const fail = (e: unknown) => { if (alive.current) { setState('idle'); onError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); } };
  useEffect(() => {
    alive.current = true;
    void window.api.voice.status().then(setStatus);
    const off = window.api.onEvent((e) => { if (e.type === 'voice') setStatus(e.status); });
    return () => { alive.current = false; off(); drop.current = true; if (recorder.current?.state === 'recording') recorder.current.stop(); };
  }, []);
  useEffect(() => {
    if (state !== 'recording') return;
    const from = Date.now();
    const t = setInterval(() => { setSeconds(Math.floor((Date.now() - from) / 1000)); if (Date.now() - from > MAX_MS) stop(); }, 250);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') stop(true); };
    window.addEventListener('keydown', key);
    return () => { clearInterval(t); window.removeEventListener('keydown', key); setSeconds(0); };
  }, [state]);
  useEffect(() => {
    if (state !== 'ask') return;
    const away = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setState('idle'); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', away);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', away); };
  }, [state]);

  const stop = (cancel = false) => { drop.current = cancel; if (recorder.current?.state === 'recording') recorder.current.stop(); };
  const start = async () => {
    setState('starting');
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, noiseSuppression: true, echoCancellation: true } }); }
    catch (e) { return fail(new Error((e as Error).name === 'NotFoundError' ? '마이크를 찾지 못했어요' : '마이크를 쓸 수 없어요. 윈도우 설정의 마이크 권한을 확인해 주세요')); }
    const end = () => stream.getTracks().forEach((t) => t.stop());
    if (!alive.current) return end();
    void window.api.voice.warm();
    drop.current = false;
    const parts: Blob[] = [];
    const r = new MediaRecorder(stream);
    recorder.current = r;
    r.ondataavailable = (e) => parts.push(e.data);
    r.onstop = async () => {
      end();
      if (drop.current) { if (alive.current) setState('idle'); return; }
      setState('working');
      try {
        const context = new AudioContext({ sampleRate: RATE });
        const sound = (await context.decodeAudioData(await new Blob(parts, { type: r.mimeType }).arrayBuffer())).getChannelData(0);
        void context.close();
        // 조용한 녹음을 넘기면 없는 말을 지어내서 미리 거른다
        if (sound.length < RATE * 0.3 || loudest(sound) < 0.004) throw new Error('소리가 들리지 않았어요. 마이크를 확인해 주세요');
        const text = await window.api.voice.transcribe(sound);
        if (!alive.current) return;
        setState('idle');
        if (text) onText(text);
      } catch (e) { fail(e); }
    };
    r.start();
    setState('recording');
  };
  const progress = status?.progress ?? null;
  if (state === 'recording') return <button type="button" className="ib mic on" aria-label="받아쓰기 끝내기" title="받아쓰기 끝내기 · Esc로 취소" onClick={() => stop()}><Square size={13} fill="currentColor" aria-hidden /><b>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</b></button>;
  if (state === 'starting' || state === 'working') return <Btn icon={LoaderCircle} className="spin" disabled label={state === 'working' ? '글로 옮기는 중' : '마이크 켜는 중'} />;
  if (progress !== null) return <button type="button" className="ib mic" disabled aria-label={`받아쓰기 모델 내려받는 중 ${Math.round(progress * 100)}%`} title="받아쓰기 모델을 내려받는 중"><Download size={15} aria-hidden /><b>{Math.round(progress * 100)}%</b></button>;
  return (
    <div className="picker" ref={box}>
      <Btn icon={MicIcon} label="받아쓰기" hint="말하면 글로 써요" onClick={() => (status?.ready ? void start() : setState('ask'))} />
      {state === 'ask' && <div className="pop get-voice" role="dialog" aria-label="받아쓰기 준비">
        <p>처음 한 번 음성인식 모델을 내려받아요. 목소리는 이 PC에서만 처리해요.</p>
        <button type="button" autoFocus className="primary" onClick={() => { setState('idle'); window.api.voice.download().catch(fail); }}><Download size={15} aria-hidden />{Math.round((status?.size ?? 0) / 1e6)}MB</button>
      </div>}
    </div>
  );
}

/** 0.1초 단위로 가장 큰 소리의 크기 */
function loudest(sound: Float32Array): number {
  let top = 0;
  for (let i = 0; i < sound.length; i += RATE / 10) {
    const part = sound.subarray(i, i + RATE / 10);
    top = Math.max(top, Math.sqrt(part.reduce((n, x) => n + x * x, 0) / part.length));
  }
  return top;
}
