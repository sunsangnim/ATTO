import type { ReactNode } from 'react';

/** 새로고침이 금방 끝나도 다시 불러왔다는 것이 보이게 스켈레톤을 잠깐은 보여준다 */
export const visibly = async <T,>(work: Promise<T>) => (await Promise.all([work, new Promise((r) => setTimeout(r, 700))]))[0];

/** 불러오는 동안 자리를 잡아 두는 회색 막대 */
export const Sk = ({ w = '100%', h = 12, r = 6 }: { w?: number | string; h?: number; r?: number | string }) => <span className="sk" style={{ width: w, height: h, borderRadius: r }} aria-hidden />;
export const Loading = ({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) => <div className={`loading ${className}`} role="status"><span className="sr">{label}</span>{children}</div>;
const times = (n: number) => Array.from({ length: n }, (_, i) => i);

/** 이미 아는 한도를 다시 읽을 때는 이름을 남겨서 줄 높이가 그대로다 */
export const LimitBars = ({ labels = [] }: { labels?: string[] }) => labels.length ? <Loading label="한도를 불러오는 중">{labels.map((l) => <div key={l} className="meter"><span>{l}</span><Sk h={6} /></div>)}</Loading> : <Loading label="한도를 불러오는 중" className="col">{times(2).map((i) => <Sk key={i} h={6} />)}</Loading>;
export const LimitRows = ({ count }: { count: number }) => <Loading label="AI 연결을 확인하는 중">{times(count).map((i) => <div key={i} className="limit"><Sk w={30} h={30} r="50%" /><div className="grow col"><Sk h={6} /><Sk h={6} /></div></div>)}</Loading>;
export const PickSkeleton = () => <Loading label="AI 연결을 확인하는 중" className="pick-sk"><Sk w={22} h={22} r="50%" /><Sk w={62} /></Loading>;
export const ModelRows = () => <Loading label="모델을 불러오는 중" className="col model-sk">{['55%', '70%', '48%', '62%', '52%'].map((w) => <Sk key={w} w={w} h={13} />)}</Loading>;
export const SettingsRows = ({ count }: { count: number }) => <Loading label="AI 연결을 확인하는 중">{times(count).map((i) => <section key={i}><div className="row"><Sk w={40} h={40} r="50%" /><Sk w={90} h={14} /></div><div className="row"><Sk w={170} h={32} r={8} /><Sk w={120} h={32} r={8} /></div></section>)}</Loading>;
export const GitRows = () => <Loading label="Git 상태를 불러오는 중" className="col"><Sk w="45%" h={16} /><Sk w="80%" />{['90%', '72%', '84%', '60%'].map((w) => <Sk key={w} w={w} />)}<Sk h={34} r={8} /></Loading>;
export const AppSkeleton = () => (
  <Loading label="앱을 여는 중" className="app">
    <div className="side"><div className="grow col room-sk">{['70%', '85%', '60%', '78%'].map((w) => <Sk key={w} w={w} h={14} />)}</div></div>
    <div className="grow blank-sk"><Sk w={310} h={28} r={9} /><Sk w="min(780px,92%)" h={56} r={28} /></div>
  </Loading>
);
