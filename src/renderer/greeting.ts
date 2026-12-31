const ANY = ['무엇을 도와드릴까요?', '무슨 생각을 하고 계세요?', '어디서부터 시작할까요?', '어떤 이야기를 나눠 볼까요?', '같이 풀어 볼 문제가 있나요?', '오늘은 무엇을 만들어 볼까요?', '고민되는 게 있으면 말해 주세요', '셋이서 머리를 맞대 볼까요?'];
const TIMES: [until: number, lines: string[]][] = [
  [5, ['아직 안 주무셨네요', '조용한 밤이네요, 뭘 해 볼까요?']],
  [11, ['좋은 아침이에요', '오늘 할 일부터 정리해 볼까요?']],
  [14, ['점심은 드셨어요?', '오후에는 뭘 해 볼까요?']],
  [18, ['좋은 오후예요', '하던 일을 이어서 해 볼까요?']],
  [24, ['좋은 저녁이에요', '오늘 못 끝낸 일이 있나요?']],
];

/** 첫 화면 문구. 시간대에 맞는 것을 섞고, 바로 전에 나온 것은 피한다 */
export function greeting(last = '', hour = new Date().getHours(), random = Math.random()): string {
  const lines = [...ANY, ...TIMES.find(([until]) => hour < until)![1]].filter((x) => x !== last);
  return lines[Math.floor(random * lines.length)];
}
