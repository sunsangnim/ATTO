<p align="center"><img src="build/icon.png" width="120" alt="ATTO 아이콘"></p>

# ATTO

**AI Talk Together On**, "엣또"라고 읽어요.

여러 AI가 한 단톡방에서 이야기하고 회의하는 윈도우용 앱이에요. 클로드, 코덱스, 제미나이는 물론 올라마, 오픈라우터, 그록, 딥시크처럼 **쓰고 싶은 AI를 골라 연결**할 수 있어요.

- **채팅:** AI 하나를 골라 묻거나 모두에게 물어요.
- **회의:** 의견, 반박, 결론 순서로 진행하고 회의록과 분담표를 남겨요.
- **작업:** 승인하면 AI별로 git worktree를 나눠 작업하고, 다른 AI가 검토해요.
- **도구:** 내장 터미널, SSH, 크롬, 받아쓰기를 쓸 수 있어요.

## 준비

쓰려는 AI만 준비하면 돼요. 하나만 있어도 되고, 연결된 AI만 앱에 나와요.

| 방식 | AI | 준비 |
|---|---|---|
| CLI | 클로드, 코덱스, 제미나이 | `claude`, `codex`, `agy`(안티그래비티)를 설치하고 로그인해요. 쓰던 구독을 그대로 써요 |
| API | Ollama, LM Studio, OpenRouter, OpenAI, Grok, DeepSeek, Mistral, Groq 등 OpenAI 호환 API | 앱 설정의 "다른 AI"에서 주소와 키를 넣고 모델을 골라요. 내 컴퓨터에서 도는 AI는 키가 없어도 돼요 |

API로 연결한 AI도 채팅, 회의, 작업, 검토에 똑같이 참여해요. 작업을 맡기려면 도구 호출(tool calling)을 지원하는 모델이어야 해요. 키는 윈도우 계정으로 암호화해서 이 컴퓨터에만 저장해요.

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

## 주의

AI가 이 컴퓨터에서 파일을 고치고 명령을 실행할 수 있는 앱이에요. 승인 카드의 내용을 꼭 확인하고 허락하세요.

Anthropic, OpenAI, Google을 비롯한 AI 회사와 관련 없는 개인 프로젝트예요. 각 이름과 로고의 권리는 해당 회사에 있어요.

## 저작권

Copyright (c) 2026 sunsangnim. All rights reserved.

코드는 볼 수 있게만 공개해요. 허락 없이 수정하거나 재배포하지 마세요.
