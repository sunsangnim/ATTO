import type { LucideIcon } from 'lucide-react';
import type { ButtonHTMLAttributes } from 'react';

/** 아이콘 버튼. 뜻은 마우스를 올리거나 화면 읽기로 알 수 있다. */
export function Btn({ icon: Icon, label, hint, count, size = 18, className = '', children, ...rest }: { icon: LucideIcon; label: string; hint?: string; count?: number; size?: number } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={`ib ${className}`} aria-label={label} title={hint ? `${label} · ${hint}` : label} {...rest}><Icon size={size} strokeWidth={1.9} aria-hidden />{count !== undefined && <b>{count}</b>}{children && <b>{children}</b>}</button>;
}
/** 누를 수 없는 표시용 아이콘 */
export function Mark({ icon: Icon, label, className = '', size = 15 }: { icon: LucideIcon; label: string; className?: string; size?: number }) {
  return <span className={`mark ${className}`} title={label}><Icon size={size} strokeWidth={2} aria-hidden /><span className="sr">{label}</span></span>;
}
