import { AGENT_NAME, type AgentId } from '../core/types';

export const mediaUrl = (path: string) => `media://f/${encodeURIComponent(path)}`;

const rays = Array.from({ length: 12 }, (_, i) => i * 30);
const ICONS: Record<AgentId | 'user', { bg: string; art: React.ReactNode }> = {
  claude: { bg: '#d97757', art: rays.map((r, i) => <line key={r} x1="20" y1="16.5" x2="20" y2={i % 2 ? 9.5 : 7.5} transform={`rotate(${r} 20 20)`} stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />) },
  codex: { bg: '#fff', art: <path fill="#000" transform="translate(8 8)" d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z" /> },
  gemini: { bg: '#fff', art: <><defs><linearGradient id="gem" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#4285f4" /><stop offset=".55" stopColor="#8b6df0" /><stop offset="1" stopColor="#d96570" /></linearGradient></defs><path fill="url(#gem)" d="M20 6c1.2 8.2 5.800 12.800 14 14-8.200 1.200-12.800 5.800-14 14-1.200-8.200-5.800-12.800-14-14 8.200-1.200 12.800-5.800 14-14z" /></> },
  user: { bg: '#8a94a6', art: <g fill="#fff"><circle cx="20" cy="15.500" r="6" /><path d="M8.500 33c1-7 5.500-10 11.500-10s10.500 3 11.500 10z" /></g> },
};

/** 추가한 AI는 이름 첫 글자로 그린다 */
const letter = (who: AgentId) => ({
  bg: `hsl(${((Number(who.slice(3)) || 0) * 137 + 60) % 360} 50% 42%)`,
  art: <text x="20" y="20" dy=".35em" textAnchor="middle" fill="#fff" fontSize="19" fontWeight="700">{[...(AGENT_NAME[who] ?? '?')][0].toUpperCase()}</text>,
});

export function Avatar({ who, src, size = 40 }: { who: AgentId | 'user'; src?: string; size?: number }) {
  if (src) return <img className="avatar" src={mediaUrl(src)} width={size} height={size} alt="" />;
  const { bg, art } = ICONS[who] ?? letter(who);
  return <svg className="avatar" viewBox="0 0 40 40" width={size} height={size} aria-hidden><rect width="40" height="40" fill={bg} />{art}</svg>;
}
