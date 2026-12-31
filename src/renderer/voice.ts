import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';

declare const voice: { onJob: (fn: (id: string, sound: Float32Array | null) => void) => void; done: (id: string, r: { text?: string; error?: string }) => void };

// 앱이 내려받아 둔 파일만 쓴다
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = '/models/';
env.useBrowserCache = false;
env.useWasmCache = false;
(env.backends.onnx as any).wasm.wasmPaths = { mjs: new URL('/ort/ort-wasm-simd-threaded.asyncify.mjs', location.href).href, wasm: new URL('/ort/ort-wasm-simd-threaded.asyncify.wasm', location.href).href };

let model: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
async function load() {
  if (!(await (navigator as any).gpu?.requestAdapter())) throw new Error('이 PC의 그래픽카드로는 받아쓰기를 돌릴 수 없어요');
  return await pipeline('automatic-speech-recognition', 'whisper-large-v3-turbo', { device: 'webgpu', dtype: { encoder_model: 'q4f16', decoder_model_merged: 'q4f16' } }) as AutomaticSpeechRecognitionPipeline;
}
// 한 번에 하나씩 처리한다
let queue: Promise<unknown> = Promise.resolve();
voice.onJob((id, sound) => {
  queue = queue.then(async () => {
    try {
      const run = await (model ??= load());
      if (!sound) return voice.done(id, { text: '' });
      const out = await run(sound, { language: 'korean', task: 'transcribe', ...(sound.length > 30 * 16_000 ? { chunk_length_s: 30, stride_length_s: 5 } : {}) });
      voice.done(id, { text: (Array.isArray(out) ? out.map((o) => o.text).join(' ') : out.text).trim() });
    } catch (e) {
      model = null;
      voice.done(id, { error: (e as Error).message });
    }
  });
});
