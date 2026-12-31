<p align="center"><img src="build/icon.png" width="120" alt="ATTO 아이콘"></p>

# ATTO

**AI Talk Together On**, "엣또"라고 읽어요.

클로드, 코덱스, 제미나이가 한 단톡방에서 이야기하고 회의하는 윈도우용 앱이에요.

- **채팅:** AI 하나를 골라 묻거나 모두에게 물어요.
- **회의:** 의견, 반박, 결론 순서로 진행하고 회의록과 분담표를 남겨요.
- **작업:** 승인하면 AI별로 git worktree를 나눠 작업하고, 다른 AI가 검토해요.
- **도구:** 내장 터미널, SSH, 크롬, 받아쓰기를 쓸 수 있어요.

## 준비

`claude`, `codex`, `agy`(안티그래비티) 중 쓰려는 것을 설치하고 로그인해 두세요. 로그인된 AI만 앱에 나와요.

## 실행

```sh
npm install --ignore-scripts
node node_modules/electron/install.js
npm run build
npm start
```

설치 파일은 `npm run dist`로 만들고 `dist/`에 나와요.

데이터는 `%APPDATA%\ai-meeting`에 저장돼요. 옛 이름이지만 쓰던 대화를 잇기 위해 그대로 둬요.

설계는 [docs/design.md](docs/design.md)에 있어요.
