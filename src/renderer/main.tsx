import { createRoot } from 'react-dom/client';
import type { Api } from '../preload/index';
import { App } from './App';
import './style.css';

declare global { interface Window { api: Api } }

// 창에 파일을 떨어뜨렸을 때 앱이 그 파일로 이동하지 않게 한다
for (const type of ['dragover', 'drop']) window.addEventListener(type, (e) => e.preventDefault());
createRoot(document.getElementById('root')!).render(<App />);
