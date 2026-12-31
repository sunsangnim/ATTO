import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('voice', {
  onJob: (fn: (id: string, sound: Float32Array | null) => void) => { ipcRenderer.on('voice:job', (_e, id, sound) => fn(id, sound)); },
  done: (id: string, r: { text?: string; error?: string }) => ipcRenderer.send('voice:done', id, r),
});
