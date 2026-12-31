import type { AgentId } from '../core/types';

export const mediaUrl = (path: string) => `media://f/${encodeURIComponent(path)}`;

const rays = Array.from({ length: 12 }, (_, i) => i * 30);
const ICONS: Record<AgentId | 'user', { bg: string; art: React.ReactNode }> = {
  claude: { bg: '#d97757', art: rays.map((r, i) => <line key={r} x1="20" y1="16.5" x2="20" y2={i % 2 ? 9.5 : 7.5} transform={`rotate(${r} 20 20)`} stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />) },
  codex: { bg: '#16181d', art: <g fill="none" stroke="#fff" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 14l6 6-6 6" /><path d="M21 27h8" /></g> },
  gemini: { bg: '#fff', art: <><defs><linearGradient id="gem" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#4285f4" /><stop offset=".55" stopColor="#8b6df0" /><stop offset="1" stopColor="#d96570" /></linearGradient></defs><path fill="url(#gem)" d="M20 6c1.2 8.2 5.800 12.800 14 14-8.200 1.200-12.800 5.800-14 14-1.200-8.200-5.800-12.800-14-14 8.200-1.200 12.800-5.800 14-14z" /></> },
  user: { bg: '#8a94a6', art: <g fill="#fff"><circle cx="20" cy="15.500" r="6" /><path d="M8.500 33c1-7 5.500-10 11.500-10s10.500 3 11.500 10z" /></g> },
};

export function Avatar({ who, src, size = 40 }: { who: AgentId | 'user'; src?: string; size?: number }) {
  if (src) return <img className="avatar" src={mediaUrl(src)} width={size} height={size} alt="" />;
  const { bg, art } = ICONS[who];
  return <svg className="avatar" viewBox="0 0 40 40" width={size} height={size} aria-hidden><rect width="40" height="40" fill={bg} />{art}</svg>;
}
