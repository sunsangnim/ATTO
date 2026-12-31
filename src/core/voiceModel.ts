import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { once } from 'node:events';

export const VOICE_MODEL = 'whisper-large-v3-turbo';
const FROM = 'https://huggingface.co/onnx-community/whisper-large-v3-turbo/resolve/20ccdf3fb3c2a33b7f66a4da0ce50b4b1c2db0c0/';
interface ModelFile { name: string; size: number; sha256?: string }
const FILES: ModelFile[] = [
  { name: 'config.json', size: 1332 }, { name: 'generation_config.json', size: 3897 }, { name: 'preprocessor_config.json', size: 340 },
  { name: 'tokenizer.json', size: 2480617 }, { name: 'tokenizer_config.json', size: 282843 },
  { name: 'onnx/encoder_model_q4f16.onnx', size: 369974078, sha256: 'aafd3383f1aa372db0825a885730ebbbae7e34871ec0460428663c69641a63d0' },
  { name: 'onnx/decoder_model_merged_q4f16.onnx', size: 193505017, sha256: '45981cdd958a4c8e1447839850d2e6e27e30974ccbe31b4a1e5ebe9ad8965a5f' },
];
export const VOICE_SIZE = FILES.reduce((n, f) => n + f.size, 0);

const has = (dir: string, f: ModelFile) => { const p = join(dir, f.name); return existsSync(p) && statSync(p).size === f.size; };
export const voiceReady = (dir: string, files = FILES) => files.every((f) => has(dir, f));

/** 받아쓰기 모델을 내려받는다. 크기와 해시가 맞는 파일만 남긴다 */
export async function downloadVoice(dir: string, progress: (ratio: number) => void, signal?: AbortSignal, files = FILES, from = FROM) {
  const total = files.reduce((n, f) => n + f.size, 0);
  let done = 0;
  for (const f of files) {
    if (has(dir, f)) { progress((done += f.size) / total); continue; }
    const path = join(dir, f.name), part = `${path}.part`;
    mkdirSync(dirname(path), { recursive: true });
    const out = createWriteStream(part);
    try {
      const r = await fetch(from + f.name, { signal });
      if (!r.ok || !r.body) throw new Error(`받아쓰기 모델을 내려받지 못했어요 (${r.status})`);
      const hash = createHash('sha256');
      let size = 0;
      for await (const chunk of r.body) {
        size += chunk.length;
        if (size > f.size) break;
        hash.update(chunk);
        if (!out.write(chunk)) await once(out, 'drain');
        progress((done + size) / total);
      }
      await new Promise<void>((ok, no) => { out.once('error', no); out.end(() => ok()); });
      if (size !== f.size || (f.sha256 && hash.digest('hex') !== f.sha256)) throw new Error('내려받은 받아쓰기 모델이 올바르지 않아요. 다시 시도해 주세요');
      renameSync(part, path);
      done += f.size;
    } catch (e) {
      out.destroy();
      if (!out.closed) await once(out, 'close').catch(() => {});
      rmSync(part, { force: true });
      throw e;
    }
  }
}
