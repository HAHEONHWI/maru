# Maru — 제품 정의서 (v0.5, 초안)

> 상태: **초안 (승인 전)** · v0.1–v0.3 2026-11-15 → v0.4 2026-11-15 ULW·포지션 재고정 → **v0.5 2026-11-18 OpenClaw 제거, Maru Server로 전환** · 소유자: chaeyn
> 이 문서는 "무엇을, 왜, 어떤 순서로" 만들지 정하는 기준 문서예요. 구현 세부는 이후 `docs/architecture/`에 둬요.
> 짧은 쐐기·카피만 보려면 [`POSITIONING.md`](POSITIONING.md)를 먼저 읽어요.
> `가정:` 표시는 아직 검증·결정되지 않은 전제예요. 현재 마일스톤에 없는 후속 기능은 [`FUTURE.md`](FUTURE.md)(추가 구현 문서)에 둬요.

## v0.5 변경 요약

**결정 (2026-11-18): OpenClaw를 완전히 걷어내고 Maru 자체 서버 "Maru Server"(`maru` CLI 포함)로 옮겨요.** 가장 큰 이유는 흐름을 직접 통제하기 위해서예요. OpenClaw 기능을 그대로 옮기지 않고, Maru에 필요한 것만 작게 새로 설계해요. 근거와 설계는 [ADR 0013](adr/0013-replace-openclaw-with-maru-server.md), [스펙 0027](specs/0027-maru-server.md)에 있어요.

- 바뀐 곳에는 **(v0.5 변경)** 표시를 달았어요: §1(계층·비교표), §2, §3, §4.5·§4.9, §5(구조도·§5.1), §6, §7(전체 교체), §9(전환 순서 메모), §10, §12, §13, §14, 부록.
- **봇 런타임은 Maru 자체 에이전트 루프예요.** 모델은 구독 로그인과 API 키(BYOK) 둘 다 쓰고, 봇마다 폴백 체인이 있어서 모델이 실패해도 봇이 조용히 멈추지 않아요 (스펙 [0026](specs/0026-model-fallback-and-failed-turns.md)·0027 §2.2). Claude Code·Codex·Cursor 같은 에이전트 CLI는 Worker 엔진이에요.
- **기기를 등록해서 써요.** 주 기기(primary) 한 대가 설정과 데이터를 갖고, 다른 기기는 설정을 읽어 캐시해요. 일은 핀, 봇의 선택, 남는 메모리·CPU 순으로 기기에 배치해요 (스펙 0027 §2.9·§2.12).
- **모든 설정은 설정 화면과 Maru 봇이 같은 서버 API로 바꿔요.** 숨은 설정 파일은 없어요.
- **뺀 것:** Discord(알림 포함 전부), "새 주제"(봇 하나는 세션 하나).
- **(2026-11-19 추가) 커넥터와 플러그인.** 봇은 외부 서비스를 브라우저 대신 커넥터(MCP 서버)로 바로 불러요. 플러그인(커넥터·스킬·설정 묶음)을 카탈로그에서 설치해요. 다른 사람에게 가는 메시지는 어떤 권한 모드에서도 초안 카드로 멈춰요 (스펙 [0028](specs/0028-connectors.md), §7).
- 전환이 끝날 때까지(스펙 0027 4단계) 기존 봇은 OpenClaw Gateway 위에서 계속 돌아요. 아래 본문은 **전환 후 목표 상태**를 적어요.
- 이 문서의 v0.2–v0.4 요약에 남은 OpenClaw 언급은 당시 기록이라 그대로 둬요.

## v0.4 변경 요약

- 포지셔닝 재고정: **온프레미스 컨트롤 플레인 + CLI형 에이전트 봇.** 멀티 기기 오케스트레이션은 **차별점(서브 카피)** 이지 카테고리 이름 아님 (§1, [`POSITIONING.md`](POSITIONING.md)).
- 실패 신호: 클라우드 봇 락인 / 채팅만 하고 산출물 없음 / **기기 넘어 맥락 복붙**.
- 계층 고정: Skill → Maru Bot(`run`) → device worker → Maru 앱(오케스트레이터 UI). ulw는 이름 미정, 동작은 `run → route → exec → artifact`.
- 비교표에 코딩 하네스(단기기 멀티 에이전트) 열을 추가하고, Maru를 하네스 클론이 아니라고 명시.
- 오케스트레이션 MVP 범위: **맥 클라이언트 + 홈 서버 워커 2노드**. Windows Computer Use 등은 FUTURE 유지.

## v0.3 변경 요약

- 포지셔닝: **오픈소스 온프레미스 AI 워크스페이스.** Grok Bot·Claude Code·Workspace 참고 앱에서 하던 일을 내 서버 위의 데스크톱 앱 하나로 모아요 (§1, 비교표).
- 오픈소스 채택을 **목표로** 올려요. 공개는 마지막 단계가 아니라 M1 직후부터예요 (§9 공개 알파, §14).
- Workspace 레포는 **설계 참고 프로젝트**예요. 작성자가 라이선스 문제가 없다고 확인해서 공개 차단 요소가 아니에요 (§8, §11).
- 개인 데이터 커밋 금지 규칙을 명시하고, 공개 전 git 기록 스캔을 체크리스트에 넣어요 (§11, §13, `AGENTS.md`).

## v0.2 변경 요약

- 저장소 결정: **홈 서버(Linux)가 기준, 클라이언트는 오프라인 캐시.** Supabase는 기본안에서 제외.
- Notion(2개 워크스페이스)·두 번째 뇌(Obsidian + MCP) **전체 대체 + 전체 이전**. Maru가 MCP를 제공해 에이전트가 계속 동작.
- Google: 개인 Gmail + 학교 Google Workspace 두 계정의 **Gmail·Calendar·Drive 전부** 사용.
- Web·iOS에서 **원격 작업(홈 서버 터미널 / Claude Code) 필수**.
- iOS: **SwiftUI 네이티브**, 개인 사용(Xcode 설치 / TestFlight 내부 배포, App Store 심사 없음).
- **Grok Bot 2주 내 완전 대체 (목표 2026-11-29)** 기준으로 마일스톤 재구성.
- 라이선스: **MIT** (OpenClaw와 동일).
- 외부 접근: **Cloudflare Tunnel + Access(앱), Tailscale(관리)** (§5.1).
- GitHub를 처음부터 오픈소스 수준으로 운영 (§13).

---

## 1. 한 줄 정의와 만드는 이유

**Maru는 내 기기들 위에서 CLI처럼 돌아가는 에이전트 봇을 묶는 온프레미스(MIT) 컨트롤 플레인이에요.**

짧은 쐐기·영문 카피·경쟁 프레임은 [`POSITIONING.md`](POSITIONING.md)에 모아 두어요. 이 절은 제품 정의의 본체예요.

영문 한 줄:

> Maru is the on-prem control plane for CLI-like agent bots across your machines.

### 쐐기 (ULW 방향)

| 축 | 의미 |
| --- | --- |
| **On-premises** | 봇·메모리·키·워커가 내가 운영하는 인프라에 있어요. 호스팅 비서 봇 SaaS가 아니에요. |
| **AI Agent Bot** | 채팅 방이 아니라 **실행하는 패키지**예요. 표준 Agent Skills(`SKILL.md`) + Maru Bot(봇 폴더: 지시문·메모리·작업 파일). **(v0.5 변경)** |
| **CLI code-tool UX** | 의도 → 실제 환경 실행 → **산출물**(브리핑·패치·파일·런 로그). 채팅은 표면이고 끝이 아니에요. |
| **Across machines (차별점)** | 맥 앱·홈 서버 등 **여러 노드**에 일을 나눠도 한 컨트롤 플레인이 이어 줘요. 기기 넘어 맥락을 복붙하는 것은 **실패 신호**예요. |

**메인 카피:** on-prem + CLI형 에이전트 봇.  
**서브 카피:** works across your machines — one control plane.  
**카테고리 이름으로 쓰지 말 것:** “multi-agent orchestration”만 단독으로 내세우기 (단어가 흔하고 온프레·봇 실행감을 가려요).

계층을 섞지 않아요.

- **Skill** = 망치 (`SKILL.md`)
- **Maru Bot** = `run` 하는 목수 (template 패키지)
- **Device worker** = Maru Server가 일을 시키는 기기. 사용자가 등록한 기기예요: 주 기기, `maru serve --join`으로 붙은 기기, ssh로 닿는 기기 **(v0.5 변경)**
- **Maru 앱** = 오케스트레이터 UI + 라이브 관측
- **ulw** = 한 방 호출 (이름 미정). 동작 약속: `run → route → exec → artifact`

엔진은 **Maru Server**예요. 봇은 Maru 자체 에이전트 루프로 돌고(모델 제공자에 직접 연결, 구독·API 키, 폴백), 사용자가 이미 쓰는 에이전트 CLI(Claude Code·Codex·Cursor 등)는 Worker 엔진으로 돌려요 (§7). **(v0.5 변경: 이전 엔진은 OpenClaw)**  
데스크톱·웹·iOS는 같은 홈 서버 진실 위에 얇은 화면이에요 (§4).

이름: **마루**는 한옥에서 모든 방이 이어지는 중심 공간이에요. 봇·기기·도구가 Maru를 중심으로 연결된다는 의미예요.

### 없애려는 실패

1. 클라우드 봇에 루틴·기억이 묶여 이사·백업이 어려워요.
2. 코딩 CLI는 센데, 일정·메일·루틴 봇은 따로 놀아요.
3. 맥에서 시킨 일을 서버/다른 기기에서 이어받으려면 사람이 맥락을 다시 설명해요.
4. 서브에이전트·백그라운드 런이 안 보여요 (§4.9).

### 비교

| | Grok Bot | OpenMausBot | Hermes Agent | OpenClaw | 코딩 하네스 (OmO·Claude Code 등) | **Maru** |
|---|---|---|---|---|---|---|
| 한 줄 | 호스팅 비서 봇 | 오픈 Grok형 채팅 앱 | 강력한 오픈 에이전트 | 오픈 에이전트 런타임 | 단기기 멀티 에이전트 코딩 | **온프레 봇 컨트롤 플레인 + 워크스페이스** |
| 첫 사용 | 설정 없음 | 서명된 설치 파일 | 설치 후 바로 동작 | Gateway·채널 설정 필요 | 도구마다 다름 | 설정 없음 (목표) |
| 공개 여부 | 비공개 | 오픈소스 (Apache-2.0) | 오픈소스 (MIT) | 오픈소스 (MIT) | 혼합 | 오픈소스 (MIT) |
| 에이전트가 도는 곳 | 호스팅 서비스 | 로컬 + 봇별 클라우드 컴퓨터 | 자체 실행 | 자체 호스팅 | 보통 개발 머신 하나 | **내 노드들** (Maru Server, v0.5 변경) |
| 봇/스킬 패키지 | 앱 안 | 연결 앱 | 스킬·도구 | 플러그인·스킬 | 하네스 고유 | **Maru Bot + 표준 스킬** |
| 기기 넘어 작업 이어짐 | 앱에 묶임 | 채팅 중심 | 범위 밖 | 런타임만 | 보통 단일 호스트 | **컨트롤 플레인 목표** (MVP: 앱+홈 서버) |
| 터미널·라이브 런 | 없음 | 채팅 중심 | 범위 밖 | 범위 밖 | 터미널 중심 | 앱에 포함 (§4.9) |

**가장 가까운 오픈 채팅 대안은 OpenMausBot**([milind-soni/OpenMausBot](https://github.com/milind-soni/OpenMausBot))이에요. Maru와 다른 점:

1. **온프레미스:** 봇별 클라우드 컴퓨터 없이 내 Maru Server와 워커에서 돌아요.
2. **CLI형 봇 단위:** 채팅 종료가 아니라 산출물까지가 한 실행이에요.
3. **워크스페이스 + 멀티 노드 경로:** 터미널·라이브 런·(목표) 기기 라우팅.

코딩 하네스(OmO, Claude Code, Codex 등)와는 **같은 링에서 1등**을 노리지 않아요. 레포 코딩 루프는 그 도구가 잘하고, Maru는 **개인 봇·승인·스킬·디바이스 워커**를 한 평면에 두는 쪽이에요.

OpenMausBot 코드는 Apache-2.0이라 참고·복사할 수 있어요. 복사하면 `docs/PROVENANCE.md`와 `THIRD_PARTY_NOTICES.md` 규칙대로 출처를 남겨요.

### 오케스트레이션 MVP 범위

- **지금 이야기할 수 있는 최소:** 맥 클라이언트 + 홈 서버 워커 **2노드**, 산출물 한곳, 라이브 런 관측.
- **나중에 (`FUTURE.md`):** Windows Computer Use, 임의 N대 메시, 타인 기기 팀 모드 등.
- 구현 전 과대 다이어그램·“orchestration OS” 마케팅은 하지 않아요.

### 왜 만드나요

- 호스팅 비서 봇·코딩 CLI·노트·일정이 흩어져 같은 맥락을 반복 설명하게 돼요.
- **대체할 수 있는 건 Maru 봇/스킬로 대체하고**, 대체할 필요 없는 건 Maru 안에서 연결해요.
- **처음부터 오픈소스(MIT)로 공개**해, 홈 서버 있는 사람이 같은 평면을 돌리게 하는 것도 목표예요 (§14).
- 성공 지표 가정: 호스팅 봇 없이 실사용 N일, 5분 설치 경로, 이식 가능한 봇/스킬 팩, 이후 2노드 데모. 스타 수 자체는 목표가 아니에요.

---

## 2. 대상 사용자

| 시기 | 사용자 | 의미 |
|---|---|---|
| 지금 (M0~M1) | 나 (메인테이너) — 학생 개발자, TypeScript/React, Web/iOS/AI | 내 워크플로에 맞춰 빠르게 결정해요. 범용 설정 UI는 미뤄요. |
| 공개 알파부터 (M1 직후~) | 오픈소스 사용자 — 자기 서버를 운영할 수 있는 개발자 | 한 줄 설치, 설정 없는 첫 실행, 개인 설정 분리가 필요해요 (§14). |

가정: 초기 오픈소스 사용자는 홈 서버(또는 VPS)에 Maru Server를 직접 운영할 수 있는 개발자예요 **(v0.5 변경)**. 비개발자용 호스팅 서비스는 범위 밖이에요.

---

## 3. 도구별 처리 방침

| 도구 | 방침 | Maru에서의 모습 |
|---|---|---|
| Grok Bot | **대체 (목표 2026-11-29)** | Maru 봇(AI 비서), Maru의 비서 패널로 표시 (M1). 엔진은 Maru Server로 전환 (v0.5 변경) |
| Notion (워크스페이스 2개) | **전체 대체 + 전체 이전** | 노트·문서·DB 기능. 이전 완료 후 Notion 연결은 읽기 전용 → 해제 (M3) |
| 두 번째 뇌 (Obsidian 볼트 + MCP) | **전체 대체 + 전체 이전** | Maru 지식 저장소. 에이전트용 **MCP는 Maru가 제공**해 기존 에이전트가 계속 동작 (M3) |
| Google (개인 Gmail + 학교 계정) | **전부 사용** | Gmail·Calendar·Drive 두 계정. M1은 봇이 홈 서버의 CLI·스킬 스크립트로 사용 (v0.5 변경), M4에 Maru 캘린더 UI |
| Calendar | **대체 (보기)** | Maru 자체 캘린더 뷰 + Google Calendar 양방향 동기화 (M4) |
| Figma | **연동** | 링크 미리보기, 임베드, Figma MCP |
| Discord | **연동 안 함 (v0.5 변경)** | OpenClaw 채널에 기대던 계획이었고 코드가 없어요. 알림·승인 채널 모두 뺐어요. 알림과 승인은 Maru 앱에서 받아요 |
| Aside (AI 브라우저) | **연동 (계속 사용)** | 로컬 MCP(`aside mcp`)/CLI로 연결 |
| Claude Code | **연동** | 데스크톱 터미널 패인에서 실행. Web/iOS는 홈 서버 원격 터미널로 실행 |
| flow (협업 툴), Cloudflare | **유지** | 설정에 등록한 MCP 서버로 연결. 비서가 도구로 사용 (v0.5 변경) |

---

## 4. 설계 원칙

1. **홈 서버가 기준(source of truth)이에요.** 노트·지식·메모리·할 일·캘린더·이벤트·감사 로그는 Linux 홈 서버가 저장하고 서비스해요. 클라이언트는 **오프라인 캐시**만 가져요. (결정 2026-11-15)
2. **클라이언트는 얇게 만들어요.** Desktop/Web/iOS는 서버 API의 화면이에요 (v0.5 변경: Discord 제외). 비즈니스 규칙을 클라이언트마다 복제하지 않아요.
3. **영향이 큰 행동은 승인 + 감사를 거쳐요.** 메일 발송, 중요한 일정 생성/변경, 파일 변경, 외부 게시, 결제는 사람 승인 후 실행하고 기록해요. 무인 실행용 승인은 **만료 시간**을 둬요.
4. **비밀값은 모델에 노출하지 않아요.** 토큰·OAuth grant는 서버(또는 Desktop Main 프로세스)만 갖고, 모델/렌더러에는 핸들만 전달해요.
5. **흐름은 Maru Server가 직접 쥐고, 서버는 작게 유지해요.** 답장·Worker·루틴·승인·읽음 상태는 서버에 한 번만 있고, 클라이언트는 그리기만 해요. 봇의 에이전트 루프도 Maru 것이라 특정 회사 CLI를 따라가지 않고, 턴은 답장이나 보이는 오류로 끝나요. 모든 설정은 설정 화면과 Maru 봇이 같은 API로 바꿔요. 필요하지 않은 기능은 넣지 않아요. (§7, ADR 0013) **(v0.5 변경: 이전 원칙은 "OpenClaw를 고치지 않고 올라타요")**
6. **상태를 섞지 않아요.** "로컬 캐시 저장", "서버 저장 완료", "외부 백업 완료"는 다른 상태로 표시해요. (참고 레포의 불변식 차용)
7. **스펙 먼저, 문서 + AGENTS.md로 진행해요.** AI 에이전트가 코드를 함께 쓰므로 경계와 규칙을 문서로 먼저 고정해요.
8. **작업은 홈 서버에서, 화면은 어디서나.** 상시 실행·원격 작업(터미널, Claude Code)은 홈 서버에 두고, Mac·웹·iPhone은 접속하는 화면이에요.
9. **돌고 있는 일은 전부 Maru에서 실시간으로 보이고 조종할 수 있어요.** 비서가 시작한 일은 모두 Maru에 나타나요: 채팅 실행(Working-for 트레이스 + 도구 단계), Worker(행 → Worker 패인, 후속 지시 입력창), Claude Code 백그라운드 실행(라이브 터미널). 사용자는 Maru만 보므로, 중요한 일이 보이지 않는 곳에서 돌면 안 돼요. (결정 2026-11-15, 스펙 [0001](specs/0001-assistant-panel.md#실시간-작업-보기)·[0005](specs/0005-background-runs.md))
10. **기기 넘어 맥락을 사람이 옮기지 않아요.** 여러 노드(맥·홈 서버·이후 워커)에 에이전트/봇이 있어도, 한 작업의 의도·상태·산출물은 Maru 컨트롤 플레인이 이어 줘요. 복붙·재설명은 협업 기능이 아니라 실패 신호로 봐요. MVP는 2노드(앱 + 홈 서버)예요. (결정 2026-11-15, [`POSITIONING.md`](POSITIONING.md))

---

## 5. 시스템 구조

```mermaid
flowchart LR
  subgraph Clients["Maru 클라이언트 (얇은 화면 + 오프라인 캐시)"]
    D["Desktop (Electron, macOS 우선)<br/>패인: 에디터·터미널·브라우저·비서"]
    W["Web"]
    I["iOS (SwiftUI)"]
  end

  subgraph Home["Linux 홈 서버 (source of truth)"]
    MS["Maru Server (주 기기: 데몬 1개 + maru CLI)<br/>봇·에이전트 루프·대화·Worker 배치·루틴·승인·기기"]
    TM["tmux<br/>Worker(에이전트 CLI)·터미널"]
    ST[("SQLite + 파일<br/>봇 폴더·미디어·런")]
    API["Maru 데이터 서비스 (M3~)<br/>노트·지식·캘린더·MCP·동기화(Yjs)"]
  end

  DV["등록한 다른 기기<br/>maru serve --join 또는 ssh<br/>Worker·터미널·설정 캐시"]

  subgraph Ext["외부 서비스"]
    MP["모델 제공자<br/>구독·API 키, 폴백"]
    GG["Google ×2 계정<br/>Gmail·Calendar·Drive"]
    FG["Figma MCP"]
    FL["flow"]
  end

  EDGE{{"Cloudflare Tunnel + Access<br/>내 도메인 (§5.1)"}}

  D -- "WebSocket + HTTP (Maru 프로토콜)" --> MS
  W & I --> EDGE --> MS & API
  MS -- "HTTPS" --> MP
  MS --> TM
  MS --- ST
  DV -- "기기가 주 기기로 연결 (같은 프로토콜)" --> MS
  MS --> GG & FL & FG
  D -- "로컬 MCP" --> AS["Aside (Mac 로컬)"]
  D -- "로컬 node-pty·tmux" --> LT["이 컴퓨터의 터미널"]
  API -- "MCP 엔드포인트" --> AG["외부 에이전트 (Claude Code 등)"]
```

**(v0.5 변경)** 구조도에서 OpenClaw Gateway와 Maru OpenClaw 플러그인이 빠지고 Maru Server가 들어갔어요. 자세한 설계는 [스펙 0027](specs/0027-maru-server.md)이에요.

- **Maru 앱 ↔ Maru Server:** WebSocket 하나(요청·응답·이벤트)와 HTTP(미디어, 페어링, 터미널)예요. 이벤트에는 순번이 있어서, 끊겼다 붙으면 마지막 순번 뒤부터 이어 받아요. 답장 하나는 메시지 하나예요.
- **Maru Server ↔ 모델:** 봇의 한 턴은 서버 안의 에이전트 루프예요. 서버가 지시문·메모리를 조립하고, 모델 제공자를 직접 부르고, 도구를 실행하기 전에 권한을 판단해요. 모델이 실패하면 재시도하고 봇의 폴백 체인으로 넘어가며, 다 실패하면 대화에 오류 행과 다시 시도가 보여요. 봇은 `maru` CLI로 서버 기능(파일 보내기, Worker, 루틴, 봇끼리 메시지, 설정)을 써요. 루틴·브리핑 결과는 그 봇의 채팅에 접히는 카드로 들어가고, 바로 아래에서 답할 수 있어요. 따로 둔 브리핑 탭은 없고, 새로 알릴 게 없는 실행은 채팅에 아무것도 남기지 않아요.
- **기기:** 주 기기 한 대가 설정·데이터·비밀값을 가져요. 다른 기기는 주 기기로 연결해 설정을 캐시하고(오프라인에서도 읽기 가능, 재연결 시 이어 받기), Worker와 터미널을 돌려요. 일을 어디서 돌릴지는 핀 → 봇의 선택 → 남는 메모리·CPU 순으로 정해요.
- **Worker·터미널:** 그 기기의 데몬이 에이전트 CLI를 tmux로 직접 띄우고 지켜봐요. 등록한 기기의 터미널을 Web·iOS·Desktop에서 서버를 거쳐 붙어요. 세션은 서버에 남아 연결이 끊겨도 유지돼요. Desktop은 "이 컴퓨터"의 터미널을 자체 프로세스로도 열어요.
- **저장:** 구조가 있는 데이터는 SQLite 파일 하나, 사람이 고치는 것(지시문·프로필·메모리·작업 파일)은 봇 폴더의 파일이에요.
- **Maru 데이터 서비스 (M3 이후, 변경 없음):** 노트·지식·캘린더 데이터의 소유자예요. 에이전트용 **MCP 엔드포인트**도 여기서 제공해요(기존 두 번째 뇌 MCP 대체). 참고 레포 PKMS의 **Yjs 동기화 개념**은 차용하되 저장소와 서버는 홈 서버에서 돌려요. Maru Server와 한 프로세스로 둘지는 M3 스펙에서 정해요.
- **Google:** 봇이 홈 서버의 CLI와 스킬 스크립트(예: gog CLI)로 두 계정의 Gmail·Calendar·Drive를 써요. 토큰은 홈 서버만 가져요.

### 5.1 외부 접근 — Cloudflare Tunnel + Access, Tailscale은 관리용

**결정 (2026-11-15):** 앱 트래픽은 **Cloudflare Tunnel + Cloudflare Access**로, SSH·관리 화면은 **Tailscale**로 나눠요.

- **이유:** Tunnel은 서버가 Cloudflare로 직접 바깥 연결(포트 7844)을 맺고, 클라이언트는 일반 HTTPS 주소로 접속해요. 그래서 **클라이언트나 서버에서 Tailscale을 꺼도 계속 동작**해요. 두 도구가 충돌한다는 공식 문서상 사례도 없어요.
- **서브도메인 (가정):** `maru.<내 도메인>`(앱 웹·API·Maru Server, v0.5 변경: `gateway.` 서브도메인 없음), `ssh.<내 도메인>`(Tailscale 꺼졌을 때 쓰는 SSH 비상 경로, 선택).
- **인증:** 브라우저는 Access 이메일 로그인, iOS·Desktop은 기기별 **서비스 토큰**(Keychain / Electron main 프로세스에만 보관, 기기 분실 시 개별 폐기). Access의 strict service token 모드를 켜요. 서버는 `Cf-Access-Jwt-Assertion` JWT를 검증하고, **Maru Server의 기기 서명 인증도 그대로 켜 둬요**(이중 잠금, v0.5 변경: 공유 토큰 대신 기기별 공개키).
- **서버 쪽 규칙:** Maru Server는 `127.0.0.1`과 Unix 소켓에만 바인딩하고 Tunnel로만 노출해요. 서버는 exit node를 쓰지 않아요(확인함). Funnel은 쓰지 않아요. 서버 호스트명에 WAF/rate-limit 규칙 1개.
- **원격 터미널:** Access 뒤의 WebSocket으로만 열고, 세션 시작을 감사 기록에 남겨요.
- **알아둘 제약:** Cloudflare가 TLS를 끝단에서 풀기 때문에 트래픽 평문을 볼 수 있어요. 응답 대기 125초 제한(스트리밍은 계속 바이트를 보내면 괜찮음), 요청 본문 100MB 제한, WebSocket은 20~30초 ping으로 유지하고 재연결을 구현해요. 무료 Zero Trust 좌석 수는 대시보드에서 확인 필요(가정: 50).
- **근거:** Cloudflare Tunnel·Access·서비스 토큰·연결 제한 공식 문서, Tailscale exit node·Linux DNS·Funnel 문서 (2026-11-15 조사).

---

## 6. 기능 영역과 플랫폼 지원 범위

표기: ● 지원 · ◐ 축소 지원 · ○ 미지원 · (Mn) 도입 마일스톤

| 영역 | 핵심 기능 | Desktop | Web | iOS |
|---|---|---|---|---|
| AI 비서 패널 | 봇 채팅, 승인 프롬프트, 세션 기록, 아침 브리핑, 루틴(스킬→정기 실행), 메모리·프로필, 서브에이전트 | ● (M1) | ● (M5) | ● + 음성 (M6) |
| Google 연동 | Gmail·Calendar·Drive 2계정 (비서 도구 경유) | ● (M1) | ● (M5) | ● (M6) |
| Workspace 셸 | 타일 패인(자체 분할 트리, [ADR 0010](adr/0010-tiled-pane-layout.md)), 레이아웃 저장, 명령 팔레트 | ◐ 단일 창 (M1) → ● (M2) | ◐ 단일/2분할 (M5) | ◐ 탭 전환 (M6) |
| 개발 도구 | 터미널(세션 유지), Claude Code 실행, 내장 브라우저 패인 | ● 로컬 + 원격 터미널 (M2) | ● 원격 터미널 (M5) | ● 원격 터미널 (M6) |
| 노트·지식 | Markdown 편집(CodeMirror + 라이브 프리뷰), 링크/백링크, 검색, DB형 컬렉션, 동기화(Yjs), MCP | ● (M3) | ● (M5) | ◐ 읽기·빠른 메모 (M6) |
| 캘린더 | 일/주/월 뷰, Google Calendar 동기화, 비서의 일정 제안(승인 후 반영) | ● (M4) | ● (M5) | ● (M6) |
| 연동 | Figma 미리보기/MCP, Aside MCP, flow(비서 도구) (v0.5 변경: Discord 제외) | ● | ◐ Aside 제외 | ◐ 알림 위주 |

### 영역별 완료 기준(요약)

- **비서:** Grok Bot으로 하던 일(브리핑, 질문, 위임, 메일·일정 확인)을 Maru 패널에서 할 수 있고, 승인 요청이 패널에 와요 (v0.5 변경: Discord 제외).
- **셸:** 앱 재시작 후 패인 배치·열린 문서·터미널 세션이 복원돼요.
- **개발 도구:** 집 밖 Web·iPhone에서 홈 서버 Claude Code 세션을 열고, 끊겼다 다시 붙어도 세션이 이어져요.
- **노트·지식:** Desktop에서 쓴 문서가 Web에서 5초 안에 보이고, 오프라인 편집이 재연결 후 병합되며, 에이전트가 MCP로 검색·읽기·쓰기 할 수 있어요.
- **캘린더:** Google Calendar 변경이 Maru에 반영되고, 비서가 만든 일정은 승인 전까지 "제안" 상태로 남아요.

---

## 7. Maru Server와 에이전트 런타임

**(v0.5 변경: 절 전체 교체.)** 이전 내용은 "OpenClaw를 포크하지 않고 업스트림 의존성으로 소비"하는 방식이었어요. 2026-11-18 결정으로 OpenClaw를 걷어내고 자체 서버로 옮겨요 ([ADR 0013](adr/0013-replace-openclaw-with-maru-server.md)). 이전 방식의 기록은 [ADR 0002](adr/0002-foundational-decisions.md)에 남아 있고, OpenClaw 판 고정을 적어 둔 호환성 문서는 Maru Server로 옮기면서 지웠어요.

### 구성

| 레이어 | 방식 |
|---|---|
| 서버 | Maru Server: 데몬 1개 + `maru` CLI. 이 레포에서 TypeScript로 만들어요. SQLite 파일 하나와 봇 폴더 |
| 봇 런타임 | Maru 자체 에이전트 루프. 모델 제공자 어댑터(API 키는 HTTP 형식 3가지, 구독은 그 회사의 에이전트 CLI를 ACP로 연결해 모델로 사용)로 어떤 제공자든 같은 방식으로 써요. 도구는 적게 유지해요 |
| Worker 엔진 | 사용자가 설치·로그인한 에이전트 CLI(Claude Code·Codex·Cursor 먼저, 이후 ACP를 말하는 다른 CLI). 등록한 기기 어디서나 tmux로 돌려요 |
| 기기 | 주 기기 1대(설정·데이터) + 등록한 기기들(`maru serve --join` 또는 ssh). 다른 기기는 설정을 읽기 전용으로 캐시해요 |
| 모델 계정 | 구독(그 회사 에이전트 CLI의 로그인을 그대로 써요. Maru는 구독 토큰을 보관하지 않아요)과 API 키(BYOK) 둘 다. 봇마다 순서가 있는 폴백 체인. 모델 목록은 계정별로 실시간 조회해 캐시해요. 비밀값은 주 기기의 봉인된 저장소에만 두고, 봉인할 방법이 없으면 저장을 거부해요(평문 저장 없음) |
| 클라이언트 연결 | Maru 프로토콜(WebSocket + HTTP), 기기별 공개키 페어링 |
| 확장 | 표준 Agent Skills(`SKILL.md`)와 **플러그인 시스템**. 플러그인은 커넥터(외부 서비스 하나 = MCP 서버 하나)·스킬·설정을 묶은 설치 단위예요. 카탈로그에서 찾아 설치하고 로그인해요. 커넥터는 계정에 붙어서 모든 봇이 함께 쓰고, 서비스 하나에 계정 여러 개(기본 계정 하나)를 붙일 수 있어요. 플러그인은 서버 안에서 코드를 돌리거나 루프에 훅을 걸지 않아요 (스펙 [0028](specs/0028-connectors.md)) |

### 원칙

1. **흐름을 직접 쥐어요.** 메시지 전달, 스케줄, Worker, 승인, 읽음 상태는 서버가 한 곳에서 정해요.
2. **작게 유지해요.** OpenClaw에 있었지만 Maru가 쓰지 않는 것(채널, 서버 안에서 코드를 돌리는 플러그인, 템플릿, scope)은 만들지 않아요. Maru의 플러그인은 커넥터·스킬·설정 묶음이에요 (스펙 0028). 목록과 이유는 스펙 0027 §1, 다른 시스템과의 비교는 §7이에요.
3. **다른 사람에게 가는 메시지는 항상 사람이 보내요.** 메일·메시지·댓글은 전체 권한(Full access)에서도 초안 카드로 멈추고, 사용자가 보내기를 눌러야 나가요 (스펙 0028 §7, 2026-11-19 결정).
4. **턴은 조용히 끝나지 않아요.** 모델이 실패하면 재시도 → 폴백 → 보이는 오류와 다시 시도 순서예요. 제공자·CLI의 변화는 어댑터 한 곳에서 받아요.
5. **OpenClaw 코드는 복사하지 않아요.** 기존 데이터는 가져오기(`maru import openclaw`)로 한 번, 읽기 전용으로 옮겨요.

### 전환

단계마다 동작하는 앱을 내요 (스펙 0027 §5): 0 서버 뼈대·CLI·프로토콜 → 1 봇 하나의 채팅(자체 루프, API 키 → 구독 계정 → 모델 목록 순, 폴백 포함, 그다음 커넥터·플러그인) → 2 Worker·에이전트 엔진 → 3 루틴·브리핑 → 4 가져오기·전환·OpenClaw 코드 삭제 → 5 기기 합류·자동 배치. 4단계 전까지 기존 봇은 Gateway에서 계속 돌고, 그동안 OpenClaw는 지금처럼 수정 없이 써요.

---

## 8. Workspace 레포(lkh0310kr/workspace) — 설계 참고 프로젝트

Workspace 레포는 **설계 참고 프로젝트**예요. Maru는 새 레포(`github.com/chaeyn/maru`)에서 처음부터 만들고, Workspace에서는 구조와 개념을 참고해요. 코드를 복사해야 할 때만 **git 기록 없이** 골라 복사·수정하고, 복사한 코드는 [`PROVENANCE.md`](PROVENANCE.md)에 기록해요.

참고할 것:

| 가져올 것 (개념/코드) | 비고 |
|---|---|
| Electron 셸 + 타일 패인(flexlayout-react) | electron-vite 구조 참고 |
| CodeMirror 6 에디터 + Markdown 라이브 프리뷰 | |
| 터미널 구조: renderer 터미널 + main node-pty, 세션 유지 | 엔진은 xterm.js 대신 **Ghostty(`ghostty-web`, MIT, 버전 고정)**. UI 원칙(Radix 위 자체 컴포넌트)의 유일한 승인 예외. 그 밖의 터미널 UI는 자체 코드. 홈 서버 원격 터미널 서비스의 기반으로도 사용 (결정 2026-11-15, 스펙 [0005](specs/0005-background-runs.md#터미널-엔진-결정-2026-11-15)) |
| 내장 브라우저 패인 (Electron `<webview>`) | |
| PKMS: **Yjs CRDT 동기화 개념**, 웹 클라이언트, SwiftUI iOS 구조 | 저장소·서버는 **홈 서버에서 실행**. Supabase / Cloudflare Workers 의존부는 가져오지 않거나 홈 서버용으로 다시 작성 |
| MCP 엔드포인트 | 기존 두 번째 뇌 MCP 대체 |
| 스펙 우선 문서 구조 + AGENTS.md 프로세스 | 인증·데이터 경계 표, 불변식 목록 |

| 가져오지 않을 것 | 이유 |
|---|---|
| 벤더링된 Claude Code 번들 | **독점 소프트웨어**. 사용자 설치본을 터미널에서 실행 |
| 월드 엔진, 벡터 툴, SRS/한자, EPUB, CAD/3D | 범위 밖 |
| 레거시 iOS 코드 | 새 iOS 클라이언트 기준으로 다시 작성 |
| git 기록 | 새 레포로 깨끗하게 시작 |

라이선스: 작성자가 Maru의 사용에 라이선스 문제가 없다고 확인했어요(2026-11-15). 공개를 막는 항목이 아니에요. 그래도 복사한 코드는 출처를 [`PROVENANCE.md`](PROVENANCE.md)에 계속 기록해요.

라이선스가 맞는 코드(MIT·Apache-2.0, 예: shadcn/ui, Vercel AI Elements)는 일을 줄여 줄 때 복사해도 돼요. `PROVENANCE.md`에 출처를 남기고 라이선스 고지를 유지해요. 라이브러리를 쌓지는 않아요. 기본은 Radix이고, 검증됐고 직접 만들기 어려운 부분에만 의존성을 더해요. (결정 2026-11-15)

---

## 9. 마일스톤

순서: **Grok Bot 대체(2주) → 공개 알파 → 데스크톱 작업 공간 → 노트 이전 → 캘린더 UI → Web → iOS → 1.0 공개 정리.**
Grok Bot을 먼저 끊는 게 가장 큰 일상 효과라서, 첫 2주는 비서 기능에만 집중해요. 노트·Notion 이전은 그 뒤에 해요.
오픈소스 공개는 마지막 단계가 아니에요. M1이 끝나면 바로 공개 알파(P)를 내고, 이후 마일스톤은 공개 상태에서 진행해요 (§14).

| 단계 | 목표 | 완료 기준 | 목표일 |
|---|---|---|---|
| **M0 기반** | 레포·연결 확인 | `chaeyn/maru` private 레포, PRODUCT.md·AGENTS.md·architecture 개요 / **§13 개발 프로세스 세팅 완료**(템플릿·라벨·CI·main 보호·LICENSE) / Electron 빈 앱이 macOS arm64에서 실행 / gateway-client로 홈 서버 Gateway에 페어링·채팅 1회 성공 | 2026-11-18 (가정) |
| **M1 Grok Bot 대체** | Grok Bot 사용 중지 | Desktop 비서 패널(OpenClaw Gateway 연결: 채팅, 세션 기록) / **아침 브리핑 + 정기 루틴** 동작 / **Gmail·Calendar·Drive 2계정**을 비서가 OpenClaw 도구로 조회·초안 작성 / **승인 요청이 패널과 Discord 양쪽**에 오고 처리 결과가 감사 기록에 남음 / **메모리·프로필** 보기·수정 / **돌고 있는 일(채팅 실행·서브에이전트·백그라운드 실행)을 패널에서 실시간으로 보고 멈추거나 지시** (§4.9) / 3일 연속 Grok Bot 없이 생활 | **2026-11-29** |
| **P 공개 알파** | 레포 공개, 첫 외부 사용자 | §11 체크리스트 중 공개 차단 항목 완료(**git 기록 개인 데이터 스캔** 포함) / 한 줄 설치 + 설정 없는 첫 실행으로 비서 패널까지 동작 / 한국어·영어 README + 실시간 작업 보기 데모 GIF / 첫 `0.x` 공개 릴리스 | M1 완료 직후 (가정) |
| **M2 Desktop 작업 공간** | 매일 여는 앱 | 타일 패인 + 패인 팝아웃 창 + 레이아웃 복원 / 터미널 패인(로컬 + 홈 서버 원격)에서 Claude Code 실행·세션 유지 / 브라우저 패인 / 명령 팔레트 / 5일 동안 터미널·에이전트 실행을 Maru로만 (스펙 [0013](specs/0013-m2-workspace-shell.md)) | 2026-12-31 |
| **M3 노트·지식 + 이전** | Notion·두 번째 뇌 완전 대체 | 홈 서버 저장 + Yjs 동기화 + 오프라인 캐시 / Markdown 편집·링크·검색·DB형 컬렉션 / MCP 엔드포인트로 기존 에이전트가 읽고 씀 / **Notion 2개 워크스페이스·두 번째 뇌 전체 이전** + 누락 검증 보고서 / Notion·두 번째 뇌 연결 해제 | — |
| **M4 캘린더 UI** | Calendar 대체 | 일/주/월 뷰 / Google Calendar 2계정 양방향 동기화 / 비서 일정 제안 → 승인 → 반영 | — |
| **M5 Web** | 어디서나 접근 | 비서 패널·노트·캘린더가 웹에서 동작 / **원격 터미널로 홈 서버 Claude Code 사용** / §5.1에서 정한 경로로 인증된 외부 접근 (Tailscale 꺼진 상태 포함) | — |
| **M6 iOS (SwiftUI)** | 모바일 | 비서(음성 포함)·승인 알림 처리 / 빠른 메모·읽기 / 캘린더 / **원격 터미널로 Claude Code 사용** / Xcode 설치 또는 TestFlight 내부 배포 | — |
| **M7 1.0 공개 정리** | 1.0 릴리스 가능 상태 | §11 체크리스트 전체 완료, 설치 문서 정리, 개인 설정 분리, 상표·이름 확정 | — |

**(v0.5 추가)** Maru Server 전환(스펙 0027 0~5단계)은 위 마일스톤과 별도로 진행해요. M2와의 순서는 미결정이에요 (§12-9). 표의 M0·M1 행에 있는 "OpenClaw Gateway"는 당시 완료 기준이라 그대로 둬요.

**(2026-11-19 추가) 로드맵 메모:** 앞으로 "공유"는 나중에 만들 **Artifacts** 기능(함께 편집하는 문서)을 뜻해요. 커넥터로 외부 서비스의 공유 버튼을 누르는 일과는 별개예요 ([`FUTURE.md`](FUTURE.md) F1).

가정: M1 일정은 학기 일정과 겹치면 기능을 줄여서라도(예: Drive는 조회만) 2026-11-29에 Grok Bot을 끊는 것을 우선해요. M2 이후 날짜는 M1 완료 후 정해요.

---

## 10. 비목표 (하지 않을 것)

- **(v0.5 변경)** OpenClaw 기능을 하나씩 그대로 옮기는 것, OpenClaw 코드 포크·복사, OpenClaw 프로토콜·플러그인·템플릿 호환 (이전 문구: "OpenClaw 포크·코어 수정 유지")
- **(v0.5 추가)** 에이전트 루프를 범용 프레임워크로 키우는 것(루프용 플러그인·훅, 제공자 프레임워크, 샌드박스). 루프는 Maru 봇에 필요한 만큼만 만들어요 (§7)
- **(v0.5 추가)** 범용 에이전트 플랫폼 기능: 채팅 채널(Discord 포함), 서버 안에서 코드를 돌리는 플러그인, 다중 사용자 권한(scope). 커넥터·스킬·설정을 묶는 플러그인 시스템은 만들어요 (§7, 2026-11-19 결정)
- Figma·Discord·Aside·Claude Code 자체를 다시 만드는 것
- 다중 사용자 협업 SaaS, 팀 권한 관리 (개인용이 우선)
- 비개발자용 호스팅 서비스 운영
- Windows/Linux 데스크톱 앱 정식 지원 (M6까지는 macOS만)
- iOS App Store 공개 배포 (당분간 개인 사용)
- 벤더링된 Claude Code 등 독점 바이너리 재배포
- 참고 레포의 범위 밖 기능(월드 엔진, SRS, EPUB, CAD/3D 등)
- 승인 없이 메일 발송·중요 일정 변경·외부 게시를 하는 자동화
- 공유(앞으로는 Artifacts, 함께 편집하는 문서), Computer Use, 로컬 에이전트 메모리 플러그인(Aside/Codex/Claude Code 선택 임포트) 등 후속 기능 → [`FUTURE.md`](FUTURE.md)

---

## 11. 오픈소스 준비 사항

| 항목 | 상태 | 할 일 |
|---|---|---|
| Maru 라이선스 | **결정: MIT** | 레포에 LICENSE 추가 (M0) |
| 참고 레포 코드 사용 | **해결됨** | Workspace 레포는 설계 참고 프로젝트. 작성자가 라이선스 문제 없음을 확인 (§8) |
| 출처 기록 | 운영 중 | [`PROVENANCE.md`](PROVENANCE.md)에 복사·수정한 파일과 원본 위치 기록 |
| 서드파티 라이선스 | 미점검 | 의존성 라이선스 목록 생성, 독점 번들 미포함 확인 |
| 비밀값·개인 데이터 (현재 트리) | 1차 스캔 완료 (2026-11-15) | 문서의 실명·학교 도메인·개인 도메인 호스트명을 일반 표현으로 바꿈. 개인 설정은 예시 파일로 분리 |
| 비밀값·개인 데이터 (git 기록) | **공개 전 필수** | 공개 직전 전체 기록을 `gitleaks`로 스캔 + 수동 grep(이메일·IP·호스트명·실명·홈 경로·내보내기 파일). 발견 시 대응(키 폐기, 기록 정리 여부)은 따로 결정 |
| 이름 충돌 | 확인됨 | GitHub의 `maru`, `maru-app`, `getmaru`, `maruhq`, `maru-os`는 이미 사용 중. 공개 레포·npm 패키지명 후보를 따로 정해야 해요 (예: `chaeyn/maru` 유지 + 패키지 `@chaeyn/maru-*`, 가정) |
| 상표 | 미점검 | 공개 전 간단한 상표 검색 |

---

## 12. 미결정 사항 (결정 필요)

v0.1의 저장소, 로컬/서버 기준, 외부 접근 방식, 이전 범위, iOS 방식, Google 범위, 웹/iOS 원격 작업, 라이선스, Grok Bot 전환 시점은 **결정 완료**되어 본문에 반영했어요.

| # | 질문 | 선택지 | 제안 (가정) | 언제까지 |
|---|---|---|---|---|
| 1 | 외부 접근 서브도메인·Access 정책 세부 | §5.1 제안대로 / 변경 | 방식은 **결정됨**(Tunnel + Access, Tailscale은 관리용). 서브도메인 이름과 SSH 비상 경로 사용 여부만 확인 | M1 (원격 사용 시작 전) |
| 2 | 이전 도구·방식 | Notion API 내보내기 → 변환 스크립트 / Notion Markdown export / 혼합 · 두 번째 뇌는 Obsidian 볼트 직접 가져오기 | DB 속성·관계·첨부·내부 링크 보존 방법, 두 워크스페이스 중복 처리, 검증(문서 수·링크 깨짐) 기준 정하기 | M3 시작 전 |
| 3 | 홈 서버 DB 엔진·백업 | Postgres / SQLite · 외부 백업 위치(R2 등) | 가정: Postgres + 파일 저장소, 암호화된 외부 백업 | M3 시작 전 |
| 4 | 메모리·프로필 저장 위치 | ~~OpenClaw 메모리 파일 그대로 / Maru DB로 이전~~ | **결정 (v0.5):** Maru Server 데이터 폴더의 Markdown 파일(공유 프로필 + 봇별 메모리, 스펙 0020 배치). 기존 파일은 가져오기로 옮겨요 (스펙 0027 §3) | 완료 |
| 5 | 공개 이름·패키지명 | `maru` 유지 + 스코프 패키지 / 다른 공개명 | §11 참고. 서버·프로토콜 패키지 공개(§14) 전에 필요 (v0.5 변경) | 공개 알파 (P) |
| 6 | "Hermes Agent 수준 성능"의 측정 기준 | 공개 벤치마크 / 내 작업 시나리오 세트 / 둘 다 | 가정: 실제 작업 시나리오(브리핑·메일·코딩 위임) 세트 + 성공률 기록 | 공개 알파 (P) |
| 7 | `LICENSE` 저작권자 표기 | 실명 유지 / GitHub 핸들만 / "Maru contributors" | 저작권 표기는 법적 의미가 있어 메인테이너가 결정 | 공개 알파 (P) |
| 8 | 한 줄 설치 방식 | 설치 스크립트 / npm / 패키지 매니저 | **결정(데스크톱):** `scripts/install.sh`를 `maru.chaeyn.com/install.sh`로 제공하고, 다운로드는 공개 R2 `releases.maru.chaeyn.com` (스펙 [0007](specs/0007-one-line-installer.md), ADR [0011](adr/0011-desktop-auto-update.md)). 레포는 private 유지. 서버 쪽·`INSTALL_FOR_AGENTS.md`는 공개 알파에서 이어서 | 공개 알파 (P) |
| 9 | **(v0.5 추가)** Maru Server 전환과 M2의 순서 | 전환 먼저 / M2를 Gateway 위에서 끝내고 전환 / 병행 | **결정됨(2026-11-18):** 0~1단계를 지금 시작하고 M2 버그 수정과 병행. Gateway에 기대는 새 기능은 만들지 않아요. 기기 단계(5)는 전환(4) 뒤에 해요 (스펙 0027 §8 질문 3) | 결정됨 |
| 10 | **(v0.5 추가)** Maru Server 설계의 나머지 질문 | 스펙 [0027 §8](specs/0027-maru-server.md#8-owner-decisions) | **결정됨(2026-11-19):** 남은 질문 1a(내 Claude·ChatGPT 구독을 그 회사 CLI를 통해 봇 루프에서 쓰기)는 개인 용도로 쓰되, 모든 구독 항목 뒤에 API 키나 다른 회사 항목을 두는 것으로 정했어요. 질문 1b: ChatGPT 구독은 Codex CLI가 아니라 OpenAI가 오픈소스·로컬 앱용으로 공개한 'Sign in with ChatGPT' 토큰 공유로 Maru가 직접 로그인하고, Claude 구독은 Claude Code를 ACP로 계속 써요. (그 전에 결정됨: 자체 루프, 제공자 전체, Discord 제외, 새 주제 제외, 리액션 유지, 수정 후 재전송 유지, Claude 구독은 에이전트 CLI를 ACP로 연결, 주 기기는 항상 켜진 홈 서버, 봉인 키는 systemd credential·Keychain·`maru unlock`, 컴포저에서 고른 모델 뒤에도 폴백 유지) | 결정됨 |
| 11 | **(2026-11-19 추가)** 커넥터·플러그인 (스펙 [0028](specs/0028-connectors.md) §12) | — | **결정됨(2026-11-19):** 고정 도구 두 개(`connector_search`·`connector_call`), 서비스마다 기본 계정(처음 붙인 계정, 바꿀 수 있음), 다른 사람에게 가는 메시지는 전체 권한에서도 항상 초안 카드, OAuth 클라이언트 메타데이터 문서는 프로젝트 사이트 `/oauth/client-metadata.json`, 플러그인 시스템을 지금 만듦, v1에 Slack·Gmail·Google Calendar·Google Drive·Figma 필수(X 없음, 필요하면 내 개발자 앱의 client id 입력). Maru Server 1단계 안(1d)에서 만들어요 | 결정됨 |

---

## 13. 개발 프로세스 (오픈소스 수준, 처음부터)

혼자 쓰는 동안에도 **공개 프로젝트처럼** 운영해요. 나중에 공개할 때 정리할 게 없도록요.

| 영역 | 규칙 |
|---|---|
| 커밋 | [Conventional Commits](https://www.conventionalcommits.org/) (`feat(scope): …`, `fix:`, `docs:`, `chore:` …). 한 커밋 = 한 논리적 변경 |
| 브랜치 | `main`은 보호(직접 push 금지, PR + CI 통과 필수). 작업 브랜치 `type/짧은-설명` |
| 이슈 | 템플릿 3종(버그·기능·작업) + 라벨(`type:*`, `area:*`, `priority:*`, `milestone` 연결). 모든 PR은 이슈에 연결 |
| PR | PR 템플릿(무엇·왜·검증·스크린샷), **merge commit**(브랜치 커밋을 그대로 main에 남김, squash·rebase 금지), PR 제목 = Conventional Commit 형식 |
| CI | GitHub Actions: PR 제목 검사, typecheck·lint·test·build (Desktop부터, Web·iOS는 해당 마일스톤에 추가). 실패 시 머지 불가 |
| 릴리스 | release-please로 CHANGELOG·버전·태그 자동화 |
| 의존성 | Dependabot(npm·GitHub Actions) 주간 업데이트. OpenClaw 패키지 수동 올림은 전환이 끝나면 없어져요 (v0.5 변경, §7) |
| 문서 | `docs/specs/`(기능 스펙 먼저), `docs/adr/`(결정 기록, 이 문서의 결정을 ADR로 옮김), `AGENTS.md`(AI 코딩 에이전트 규칙) |
| 개인 데이터 | 실명·이메일·전화번호·주소·계정 ID·토큰/키·내 기기의 IP/호스트명·채팅/비서 내보내기·메모리/프로필 파일·실제 앱 스크린샷 커밋 금지. 비공개 자료는 레포 밖 비공개 폴더에 두고, 테스트는 합성 데이터만 써요. 자세한 규칙은 `AGENTS.md` |
| 공동체 파일 | `LICENSE`(MIT), `README`, `CONTRIBUTING`, `CODE_OF_CONDUCT`(Contributor Covenant), `SECURITY`, `CODEOWNERS` |
| 비밀값 | 레포에 비밀값 금지. `.env.example`만 커밋, GitHub secret scanning·push protection 켜기 |

### 13.1 빌드와 배포

| 대상 | 빌드·서명 | 배포 |
|---|---|---|
| **Desktop (Electron) 개발·테스트** | `npm run dist:mac:dev`: `out/`을 비운 뒤 다시 컴파일(빌드 스탬프 포함) → Developer ID **서명만**, 공증 없음 (`-c.mac.notarize=false`). `curl \| sh`로 받은 설치본은 quarantine이 없어 Gatekeeper가 공증을 요구하지 않아요. 서명은 `safeStorage`·기기 페어링용 Keychain identity를 안정적으로 유지해요. 브라우저로 받은 비공증 DMG는 Gatekeeper가 막아요 | `apps/desktop/release/Maru-mac-arm64.dmg` + `.sha256` (로컬 또는 공유) |
| **Desktop 태그 릴리스** | `npm run dist:mac` / GitHub Actions (`desktop-build`): 마찬가지로 먼저 깨끗이 컴파일한 뒤 macOS arm64 DMG·ZIP·Linux x86_64 AppImage 빌드. Apple 시크릿이 있으면 **서명 + 공증** | 같은 자산을 GitHub Release에 첨부하고, 공개 R2(`releases.maru.chaeyn.com/desktop/<tag>/` + `desktop/latest/`)에도 올린다: 안정 이름·`.sha256`·`latest-mac.yml` / `latest-linux.yml`·blockmap (스펙 [0007](specs/0007-one-line-installer.md), [0014](specs/0014-desktop-auto-update.md), ADR [0011](adr/0011-desktop-auto-update.md)). 한 줄 설치와 in-app 업데이트는 R2를 본다 |
| **Desktop Nightly 채널** | GitHub Actions (`desktop-dev-build`, manual dispatch): mac arm64 (linux x64는 `linux=true` 입력일 때만). 버전은 `<base>-nightly.<n>`: base는 다음 minor, 단 Beta·Stable이 이미 낸 base면 다음 patch (0.7.0-beta.1 뒤 Nightly는 `0.7.1-nightly.1`). n은 base 버전마다 1부터, 피드 기준 +1. Apple 시크릿이 있으면 서명+공증. concurrency로 최신 커밋만 남김 | R2 `desktop/nightly/`(+ `desktop/<version>/`, 호환용 `desktop/dev/` 미러). `desktop/latest/`는 건드리지 않음. Settings에서 Nightly opt-in; `MARU_CHANNEL=nightly` (레거시 `dev`는 `desktop/dev/`) |
| **Desktop Beta 채널** | GitHub Actions (`desktop-beta-build`, manual dispatch on main or a release branch): mac arm64·linux x64. 버전은 `<base>-beta.<n>`: base는 다음 minor, 단 Stable이 이미 낸 base면 다음 patch. n은 base 버전마다 1부터, 피드 기준 +1. Apple 시크릿이 있으면 서명+공증 | R2 `desktop/beta/`(+ `desktop/<version>/`)만 갱신. Settings에서 Beta opt-in; `MARU_CHANNEL=beta`. Stable보다 낮은 버전으로 다운그레이드하지 않음 |
| **iOS (M6, SwiftUI)** | **Xcode Cloud** (App Store Connect) | **TestFlight** 내부 배포 |

Electron 데스크톱에는 Xcode Cloud를 쓰지 않아요. Xcode Cloud는 Xcode 프로젝트·App Store·TestFlight 경로용이고, Developer ID로 서명된 DMG 배포와는 맞지 않아요.

---

## 14. 오픈소스와 생태계

**목표: 오픈소스 사용자가 실제로 설치하고, 쓰고, 확장하게 만드는 것.** 공개는 "나중에 정리해서 올리는 일"이 아니라 제품 목표예요. 그래서 처음부터 공개를 막는 것(개인 데이터, 손으로 하는 설정)을 만들지 않아요.

| 레버 | 내용 | 언제 |
|---|---|---|
| 한 줄 설치 | 명령 한 줄로 서버 쪽(Maru Server, v0.5 변경)과 데스크톱 앱을 설치해요. 에이전트가 읽고 설치를 대신 진행할 수 있는 `INSTALL_FOR_AGENTS.md`도 둬요 (계획) | 공개 알파 (P) |
| 설정 없는 첫 실행 | 첫 실행에서 Maru Server 찾기·페어링·기본 비서까지 자동으로 끝나요 (v0.5 변경). 설정 파일은 나중에 읽고 고칠 수 있게 사람이 읽는 형식으로 둬요 | 공개 알파 (P) |
| 스킬·루틴 팩 (v0.5 변경) | Grok Bot 대체 프리셋(아침 브리핑, 메일·일정 정리 등)을 표준 Agent Skills(`SKILL.md`) 폴더로 만들어, Maru 없이도 스킬을 읽는 에이전트 CLI에서 쓸 수 있게 해요. ClawHub 게시 계획은 없어졌어요 | M1 이후 |
| 서버·프로토콜 패키지 (v0.5 변경) | Maru Server(`maru` CLI)와 프로토콜 타입 패키지를 공개해 다른 클라이언트도 붙을 수 있게 해요 (이름은 §12-5). `packages/openclaw-bridge` 공개 계획은 없어졌고, 패키지는 전환 4단계에서 지워요 | 공개 알파 (P) |
| 한국어 + 영어 README | 첫 화면 문서를 두 언어로 유지해요 | 공개 알파 (P) |
| 데모 GIF | 실시간 작업 보기(Working-for 트레이스, 서브에이전트, 라이브 터미널)를 짧은 GIF로 README에 보여줘요. 합성 데이터로 찍고 실제 계정·대화는 쓰지 않아요 | 공개 알파 (P) |
| 빠른 공개 릴리스 | release-please `0.x` 라인으로 작은 릴리스를 자주 내요 (가정: 주 1회 이상) | 공개 알파부터 계속 |

가정: 첫 외부 사용자는 자기 서버를 운영하는 개발자예요(§2). 비개발자용 호스팅은 여전히 범위 밖이에요(§10).

---

## 부록: 참고 자료

- 참고 레포 README·전체 구조: `lkh0310kr/workspace` — `README.md`, `docs/architecture/01-overview.md` (Electron + flexlayout + xterm/node-pty + CodeMirror 6 + `<webview>`, PKMS Server = Supabase/R2/GitHub, Home Server = D1)
- (v0.5: 전환 전 기록) OpenClaw 문서: `gateway/clients.md` (gateway-client/protocol 패키지, 정확한 버전 고정, 클라이언트·Gateway 함께 테스트), `plugins/building-plugins.md` (플러그인 API는 실험적, 호스트 버전 고정)
- 후속 기능: [`FUTURE.md`](FUTURE.md) (공유 = Artifacts, Computer Use)
