# 0004. 메모리와 프로필

- 상태: accepted (패널 M1); M2 확장은 [0020](0020-memory-and-artifacts.md)
- 마일스톤: M1 (Grok Bot 대체); M2 Desktop 작업 공간은 스펙 0020
- 이슈: #7, #70; M2 #212
- 관련: [PRODUCT.md](../PRODUCT.md) §12.4, 스펙 [0001](0001-assistant-panel.md)·[0005](0005-background-runs.md)·[0008](0008-gateway-connection-settings.md)·[0018](0018-agent-first-conversations.md)·[0020](0020-memory-and-artifacts.md)

## 목표

에이전트가 나를 기억하는 방식을 OpenClaw 메모리로 옮기고, 패널에서 보고 고칠 수 있게 해요.
기존 Grok Bot의 메모리, 사용자 정보, 스킬을 비공개로 가져오는 절차를 정해요.

## 사용자 스토리

- 나는 모든 에이전트가 같은 사용자 프로필(호칭, 시간대, 말투, 글쓰기 규칙)을 쓰길 원해요.
- 나는 에이전트마다 자기 도메인의 결정과 사실을 따로 기억하길 원해요.
- 나는 백그라운드 실행 결과 같은 작업 기록이 날짜별 일지로 남길 원해요.
- 나는 패널에서 메모리를 보고, 틀린 걸 고치거나 지우길 원해요.
- 나는 Grok Bot에서 쌓은 메모리와 스킬을 잃지 않길 원해요. 단, 레포에는 절대 들어가지 않아야 해요.

## 범위

| 포함 (M1) | 제외 (M1) | M2 ([0020](0020-memory-and-artifacts.md)) |
|---|---|---|
| 공유 사용자 프로필 | Maru DB로 메모리 이전 (M3에서 재검토) | 봇별 `memory/`·`work/`·`artifacts/` 폴더 맵 |
| 에이전트별 메모리 | 노트·지식 저장소 (M3) | Settings → Memory (타입별 탭·삭제·보내기·보존·History) |
| 일지 (작업 기록) | | 턴당 로딩 예산·경고, 배경 정리, speaks-up |
| 패널 보기·수정 | | |
| Grok 내보내기 가져오기 절차 | | |

## 설계

### 세 층

| 층 | OpenClaw 파일 | 범위 | 내용 |
|---|---|---|---|
| 사용자 프로필 | `USER.md` | 모든 에이전트 공유 | 호칭, 시간대, 언어·말투, 글쓰기 금지 표현, 소속(일반화된 역할), 승인 선호. 지시문 형태로 쓰고 관찰 날짜와 active / superseded 표시를 달아요. |
| 에이전트 메모리 | `MEMORY.md` | 에이전트별 | 도메인의 결정, 사실, 진행 상태. 각 항목에 "(기준일)"을 붙여요. |
| 일지 | `memory/YYYY-MM-DD.md` | 에이전트별 | 백그라운드 실행 결과, 회의·작업 요약. 한 줄에 시각, 실행 이름, 종료 코드, 소요 시간, 결과 요약. |

- 공유 프로필은 파일 하나를 두고 각 에이전트 workspace에서 참조해요. 복사본을 여러 개 두지 않아요.
- 선호가 바뀌면 기존 항목을 superseded로 바꾸고 새 항목을 써요. 모순되는 active 항목을 두지 않아요.
- 메모리 기록은 비서실장이 직접 해요. 별도 메모리 에이전트는 없어요. (스펙 0001)
- 일지는 OpenClaw dreaming이 `MEMORY.md`로 요약해요.

### 메모리에 넣지 않는 것

- 비밀값, 토큰, 계정 비밀번호, 결제 정보.
- 오래 남길 규칙. 규칙은 `AGENTS.md`나 스킬에 둬요.
- 다른 사람의 개인 정보는 작업에 꼭 필요한 최소한만 넣어요.

### 패널

- 오른쪽 레일(Activity / Library / Subagents / Runs 옆)에 **Memory** 탭을 둬요. 고른 에이전트의 `USER.md`(프로필 지시문), `MEMORY.md`(내구성 노트), 최근 `memory/YYYY-MM-DD.md` 일지를 보여 줘요.
- 읽기는 Gateway `agents.files.list` + `agents.files.get`이에요 (`operator.read`). 쓰기는 `agents.files.set`이고 프로토콜상 `operator.admin`이 필요해요.
- `USER.md`와 `MEMORY.md`는 Markdown editor-lite예요. Edit는 mono textarea, Preview는 기존 Markdown 렌더러예요. 저장 전에 확인 대화상자를 띄워요.
- 충돌 감지: 불러올 때 받은 `hash`(없으면 `expectedMissing`)를 `agents.files.set`에 실어요. 서버 파일이 바뀌었으면 덮어쓰지 않고 다시 읽어 보여 줘요.
- 연결에 `operator.admin`이 없으면 탭은 읽기 전용이고, `operator.read` / `operator.write`만 있을 때 왜 저장할 수 없는지 이유를 보여 줘요.
- 일지 날짜 파일은 패널에서 읽기만 해요. 삭제도 같은 `agents.files.set` 경로로 하고, 감사 기록에 남겨요. (스펙 0003; 삭제 UI는 후속)
- **M2:** Settings → Memory가 타입별 전체 제어 화면이 돼요. 레일 탭은 빠른 편집으로 남아요. 폴더 맵·보존·배경 정리·speaks-up은 스펙 [0020](0020-memory-and-artifacts.md)예요. OpenClaw 파일 이름은 그대로 두고 Maru 타입(Profile / Facts / Episodic)으로 보여 줘요.

### Grok 내보내기 가져오기

이 절차는 홈 서버에서 비공개로 실행해요. 내보내기 파일, 변환 결과, 체크리스트는 레포에 커밋하지 않아요.

1. 내보내기 JSON을 레포 밖 비공개 폴더에 둬요. 파일 권한은 0600이에요.
2. 봇마다 `instructions`, `memories`, `user_facts`, `skills`, `routines`, `apps`를 뽑아요.
3. `user_facts` 중 모든 봇에 공통인 항목을 모아 `USER.md` 후보를 만들어요. 중복과 모순은 사람이 골라요.
4. 봇별 `memories`를 대응하는 에이전트의 `MEMORY.md`로 옮겨요. "[journal]" 항목은 날짜별 일지 파일로 보내요.
5. `instructions`의 역할·규칙은 에이전트 `AGENTS.md`로, 반복 절차는 스킬로 옮겨요. 기존 상태 보고(외부 알림 채널) 블록은 버려요.
6. 봇 사이에 중복된 스킬은 공유 스킬 폴더에 하나만 두고, 에이전트별 스킬 허용 목록으로 나눠요.
7. `routines`는 스펙 0002의 automation으로 다시 만들어요. 그대로 복사하지 않아요.
8. 내보내기 안의 비밀값 자리(가려진 토큰, 웹훅 키)는 새로 발급해 SecretRef로 넣어요.
9. 비공개 동등성 체크리스트로 빠진 항목을 확인해요.
10. 레포 쪽에서는 `git status`가 깨끗한지, 개인 데이터 grep에 걸리는 게 없는지 확인해요.

- OpenClaw Control UI의 **Import Memory**는 Codex, Claude Code, Hermes용이라 Grok 내보내기에는 쓰지 않아요.
- 2~4단계와 루틴 제안, 비밀값 보고는 [`packages/memory-import`](../../packages/memory-import/README.md) CLI로 해요. 이 도구에는 데이터가 없고, 입력과 출력은 레포 밖 비공개 폴더에만 둬요. `~/.openclaw` 안에는 쓰지 않아요.

### 로컬 에이전트 메모리 플러그인 (후속, optional)

Aside · Codex · Claude Code 등 **맥에 남는 세션·메모리**는 M1 필수 범위가 아니에요. 코어 메모리 저장소를 합치지 않고, **optional 플러그인**으로 조회·선택 승격만 해요. 양방향 자동 동기화는 하지 않아요.

- 기획 본문: [`FUTURE.md`](../FUTURE.md) **F4**
- Grok 1회 임포트(위)와 경로·시점을 분리해요. Grok=서버 마이그레이션, F4=맥 로컬·지속 소스
- 승격 시에도 이 스펙의 패널·`agents.files.set`·비밀값 grep·감사 규칙을 그대로 써요

## 보안·승인

- 메모리 파일은 홈 서버에만 있어요. 클라이언트는 화면에 보여 줄 때만 읽어요.
- 가져오기 결과물에 비밀값이 섞였는지 grep으로 확인한 뒤 적용해요.

## 테스트 계획

- 공유 프로필의 호칭을 바꾸고 두 에이전트가 모두 새 호칭을 쓰는지 확인해요.
- 한 에이전트에게 "기억해"라고 말하고 그 에이전트의 `MEMORY.md`에만 들어가는지 확인해요.
- 패널에서 메모리 한 줄을 고치고 다음 세션에 반영되는지 확인해요.
- 가져오기 후 비공개 체크리스트의 메모리·스킬 항목을 하나씩 대조해요.

## 열린 질문

1. 공유 프로필을 심볼릭 링크로 둘지, OpenClaw의 공유 bootstrap 설정으로 둘지 확인해요.
2. 에이전트 사이 메모리 검색(QMD 백엔드)을 M1에 켤지 정해요.
3. 메모리 저장 위치를 M3에 Maru DB로 옮길지 정해요. (PRODUCT.md §12.4)
4. 로컬 에이전트 메모리 플러그인(F4) 착수 시점과 어댑터 우선순위(Aside 먼저 등)를 정해요.
5. M2 폴더 레이아웃·Gateway allowlist·삭제 RPC는 스펙 [0020](0020-memory-and-artifacts.md) Gateway gaps에서 추적해요.
