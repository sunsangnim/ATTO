import { FilePenLine, Hand, ShieldAlert, ShieldCheck, type LucideIcon } from 'lucide-react';
import type { Approval } from '../core/types';

/** 모델 선택창과 설정에서 같이 쓰는 승인 모드의 이름과 설명 */
export const APPROVAL: Record<Approval, { icon: LucideIcon; name: string; hint: string }> = {
  ask: { icon: Hand, name: '승인 요청', hint: '파일 수정과 명령을 매번 물어봐요' },
  edit: { icon: FilePenLine, name: '편집 허용', hint: '프로젝트 파일은 바로 고치고, 명령은 물어봐요' },
  auto: { icon: ShieldCheck, name: '대신 승인', hint: '읽기 명령은 바로, 나머지는 다른 AI가 보고 허용해요. 위험하거나 애매하면 물어봐요' },
  full: { icon: ShieldAlert, name: '전체 액세스', hint: '파일 수정, 명령, SSH, 사이트를 묻지 않고 허용해요' },
};
