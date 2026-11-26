# Maru

> 마루 — 한옥에서 모든 방이 이어지는 가운데 마루.

[English](README.md)

**Maru는 AI 봇을 내 컴퓨터에서 돌린다.** 봇은 집이나 내 Mac에 설치한 서버인 Maru Server에 산다. 대화는 Maru 데스크톱 앱에서 한다. 봇은 내 컴퓨터에서 실제로 일하고 파일, 문서, 페이지를 결과로 남긴다.

Maru는 오픈 소스(MIT)다. 호스팅되는 부분이 없다. 봇, 대화, 키는 내 서버에 남는다.

**상태: pre-alpha.** 거친 부분이 있다. 피드백은 Maru Discord로: DISCORD_INVITE_URL

## 지금 Maru가 하는 일

- **내 서버의 봇.** Maru Server가 봇, 대화, 기억, 비밀값을 갖고, 앱을 닫아도 계속 일한다. 봇마다 모델, 지침, 폴더가 따로 있다. 템플릿으로 시작할 수 있다(`maru bot templates`).
- **데스크톱 앱.** 봇과 대화하고, 봇이 하려는 일을 승인하고, 작업을 실시간으로 본다. 앱에서 하는 일은 모두 `maru` 명령으로도 할 수 있다.
- **다른 컴퓨터에서 일하기.** ssh로 접속하는 컴퓨터를 추가하거나(`maru device add`) 다른 컴퓨터를 서버에 합류시킨다(`maru serve --join`). 봇은 코딩 작업을 고른 컴퓨터의 Worker(Claude Code, Codex 등)에게 맡기고, 사람은 Worker의 터미널을 보거나 직접 조작할 수 있다.
- **아티팩트와 문서.** 봇이 파일과 작은 인터랙티브 페이지를 넘겨주면 대화 옆에 열린다. 같은 창에서 Markdown 문서를 쓰고, 서로 링크하고, 컬렉션으로 모은다.
- **앱 연결(Connect apps).** Gmail, Google Calendar, Google Drive 같은 서비스를 한 번 연결하면 모든 봇이 쓴다. 플러그인은 커넥터와 그 사용법을 설명하는 스킬을 더한다.
- **컴퓨터 사용.** 봇이 Mac의 앱이나 Docker 컨테이너 안의 Linux 데스크톱을 조작한다. 사람은 지켜보다가 언제든 넘겨받을 수 있다.
- **사용량.** **Settings → Usage**에서 모델 계정마다 한도를 얼마나 썼는지, 언제 초기화되는지 본다.
- **Discord 상태 표시.** 원하면 Discord 프로필에 "using Maru"를 보여 준다. 봇 이름, 대화 제목, 메시지 내용은 보이지 않는다. **Settings → General**에서 켜기 전에는 꺼져 있다.
- **루틴과 승인.** 봇은 정해진 시각에 일할 수 있다. 바깥에 영향을 주는 행동은 승인을 기다리고, 결정은 감사 기록에 남는다.

## 스크린샷

추가 예정:

- Get started: Maru가 살 곳 고르기
- 봇과의 대화와 옆에 열린 아티팩트
- Worker의 실시간 터미널
- Connect apps
- Settings → Usage
- 컴퓨터 사용: 봇이 데스크톱을 조작하는 모습

## 요구 사항

| 구성 요소 | 실행 환경 |
| --- | --- |
| 데스크톱 앱 | Apple Silicon(arm64) macOS |
| Maru Server | macOS 또는 Linux, Node 24 이상과 npm, tmux 3.2 이상. Linux는 `make`, `python3`, C++ 컴파일러도 필요 |

서버는 앱과 같은 Mac에서 돌려도 되고, ssh로 접속하는 다른 컴퓨터에서 돌려도 된다.

## 설치

[docs/install.md](docs/install.md)를 따른다(영문). AI 코딩 에이전트에게 맡겨도 된다. 이 저장소 링크를 주고 "이거 내 맥에 설치해 줘"라고 하면 에이전트가 [INSTALL_FOR_AGENTS.md](INSTALL_FOR_AGENTS.md)를 따라 설치한다.

## 문서

- [설치 안내](docs/install.md)와 [에이전트용 설치 안내](INSTALL_FOR_AGENTS.md)
- [제품 정의](docs/PRODUCT.md)와 [포지셔닝](docs/POSITIONING.md)
- 코드보다 먼저 쓰는 [스펙](docs/specs/)과 [아키텍처 결정 기록](docs/adr/)
- [Maru Server](docs/specs/0027-maru-server.md): 서버, 명령, 기기, 원격 접속
- 모든 Maru Server에 들어 있는 [스킬](skills/)과 [선택 플러그인](plugins/) (`maru plugin install --folder plugins/<name>`)
- [디자인 시스템](DESIGN.md)

## 기여

[CONTRIBUTING.md](CONTRIBUTING.md)를 본다. 보안 문제는 [SECURITY.md](SECURITY.md).

## 라이선스

[MIT](LICENSE)
