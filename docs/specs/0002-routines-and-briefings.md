# 0002. 루틴과 브리핑

- 상태: draft
- 마일스톤: M1 (Grok Bot 대체); Briefings 탭의 루틴 카드는 M2 [0018](0018-agent-first-conversations.md)
- 이슈: #7, #71 (패널에서 루틴 켜기/끄기·즉시 실행), #73 (maru-brief 스킬), #89 (일정 편집), #157 (승인 후 메일 보내기·읽기/보내기 분할), #166 (Briefings 피드), #192 (에이전트 우선 대화)
- 관련: [PRODUCT.md](../PRODUCT.md) §6, 스펙 [0001](0001-assistant-panel.md)·[0003](0003-approvals-and-safety.md)·[0018](0018-agent-first-conversations.md)

## 목표

정해진 시각의 브리핑과 새 메일·협업 툴 글에 대한 즉시 알림을 OpenClaw automation으로 옮겨요.
알릴 게 없으면 조용히 끝나고, 이미 알린 건 다시 알리지 않아요.

## 사용자 스토리

- 나는 평일 아침, 주말 아침, 주말 전날 밤에 각각 다른 범위의 브리핑을 받길 원해요.
- 나는 하루 중 새로 생긴 할 일을 짧은 알림으로 받길 원해요. 새 게 없으면 아무 메시지도 받고 싶지 않아요.
- 나는 메일이나 협업 툴에 내가 조치할 글이 올라오면 바로 알림을 받길 원해요.
- 나는 무엇을 알리고 무엇을 건너뛸지 규칙을 설정으로 바꾸길 원해요.
- 나는 한 번만 도는 알림(예: 특정 날짜 리마인더)을 만들고, 돈 뒤 자동으로 꺼지길 원해요.

## 범위

| 포함 (M1) | 제외 |
|---|---|
| 정기 브리핑 (평일·주말·주간 변형) | 루틴 생성·일정·프롬프트 편집 UI (설정 파일 / Gateway 설정) |
| 즉시 알림 (메일, 협업 툴 글) | 캘린더 쓰기 (M4, 제안만) |
| 저녁 새 할 일 점검 | 할 일 저장소 자체 (M3 노트·지식) |
| 중복 방지 저장소 | |
| 분류 규칙 (설정 가능한 필터) | |
| 일회성 루틴, 시작일 이전 건너뛰기 | |
| Activity **Upcoming routines**: 목록·켜기/끄기·지금 실행·마지막 세션 열기 (#71), 일정 편집 (#89) | |
| Settings → Briefings: 루틴별 요일·시각 편집 (#89) | |
| Briefings 받은편지함·세션: 브리핑 피드 (스케줄러 프롬프트 숨김, 카드·조용한 줄) (#166) | |

## 설계

### 루틴 종류

모든 시각은 사용자 시간대 기준이에요. 시각과 요일은 사용자 설정값이에요.

| 루틴 | 기본 일정 (예시) | 읽는 곳 | 조용히 끝남? |
|---|---|---|---|
| 평일 아침 브리핑 | 평일, 사용자 지정 아침 시각 | 캘린더(오늘~이번 주 마지막 평일), 메일 계정 전부(지난 브리핑 이후), 협업 툴 공지, 할 일 | 아니요. 항상 보내요. |
| 주말 아침 브리핑 | 토·일, 사용자 지정 시각 | 캘린더(주말 + 다음 주), 메일, 협업 툴, 할 일 | 아니요. 항상 보내요. |
| 주말 전날 밤 브리핑 | 금요일 밤 | 캘린더(주말 + 다음 주), 오늘 아침 이후 메일·협업 툴, 할 일 | 아니요. 할 일이 없으면 "이번 주말 할 일 없음" 한 줄. |
| 저녁 새 할 일 점검 | 매일 밤 1회 | 즉시 알림이 보지 못하는 메일, 메신저 DM·멘션 | 예 |
| 협업 툴 확인 | 평일 여러 시각 (쉬는 시간 등 사용자 지정 슬롯) | 협업 툴 최근 알림 목록 | 예 |
| 즉시 메일 알림 | 메일 도착 시 (이벤트) | 그 메일 하나 | 예 |
| 소셜 트렌드 브리핑 | 하루 여러 번 | 타임라인 | 아니요. 매번 최소 1개 보내요. |
| 일회성 리마인더 | 특정 날짜·시각 1회 | 루틴이 정한 곳 | 실행 뒤 스스로 꺼져요. |
| 분기·주간 점검 | 사용자 지정 | 루틴이 정한 곳 | 예. 의미 있는 변화, 실패, 필요한 조치만 알려요. |

### 브리핑 구성

평일 아침 브리핑은 이 순서로 짧게 써요. 다른 변형은 범위만 바꿔요.

1. 오늘 꼭 해야 하는 것 (마감 시각 표시)
2. 오늘 일정 (시간순)
3. 이번 주 남은 할 일
4. 새 메일 요약 (계정별, 중요한 것 먼저)
5. 협업 툴 공지 요약
6. 이번에 할 일 목록에 새로 넣은 항목
7. 읽지 못한 소스가 있으면 한 줄 (예: 인증 만료)

- 마감 시각은 원문 그대로 옮겨요. 원문에 없으면 "미확인"이라고 써요.
- 지난 브리핑 내용을 다시 요약하지 않아요.
- 지난 마감 항목은 다중 선택 체크박스로 한 번 물어요. 거절하거나 답하지 않은 항목은 다시 묻지 않아요.

### 즉시 알림 형식

- 항목당 최대 3줄이에요: 무엇, 마감·날짜, 원문 링크.
- 인사말과 요약 반복은 넣지 않아요.

### 패널: Briefings 피드 (#166) → M2 루틴 필터 (#192)

**M1 (#166):** Briefings는 봇 채팅이 아니라 **브리핑 피드**로 읽혀야 해요. 일반 에이전트 채팅의 말풍선·Worked for 타임라인은 그대로 두고, `:briefing` / `:cron:` 세션만 아래 규칙을 적용해요.

**M2 (스펙 0018):** Gateway cron 설정·실행 세션 키는 바꾸지 않아요. 루틴 결과 **카드**는 사이드바 **Briefings** 탭에만 나타나요. 봇 대화 `agent:<id>:main`에는 카드도, 조용한 줄도, 루틴 출력도 들어가지 않아요. 루틴 생성·변경 같은 시스템 이벤트는 대화에 남아요.

- 루틴 세션은 `isBriefingSession`이 고르는 모든 키예요(`agent:<id>:briefing`, `agent:<id>:cron:…`). Maru는 한 봇의 루틴 세션을 `agent:<id>:briefing` 키 하나의 채팅으로 읽어요. cron job의 `sessionKey`가 job을 만든 대화(`agent:<id>:main`)를 가리켜도 그 대화는 루틴 세션이 아니에요. Briefings는 그 transcript를 읽지 않아요.
- 미읽음: 루틴 세션의 미읽음은 Briefings 배지에만 세요. 봇 아바타 배지에는 들어가지 않아요. Briefings 탭을 열면 그 봇의 루틴 세션이 모두 읽음이 돼요. 봇 대화를 연다고 읽음이 되지는 않아요.
- 알림: 루틴 답장 알림은 그 봇의 Briefings 탭을 열어요. `NO_REPLY` / `HEARTBEAT_OK`로 끝난 실행은 알림도 미읽음도 만들지 않아요.

| 항목 | 동작 |
|---|---|
| 스케줄러·하트비트 user 턴 | 메시지로 보이지 않아요. 먼저 transcript의 `provenance`(`kind: internal_system`, `sourceTool`이 `cron` / `cron_execution` / `heartbeat` 등)와 `display: false`로 가려요. 메타가 없으면 `[cron:…]` 선행 태그나 `[OpenClaw heartbeat poll]` 같은 알려진 wake 마커로만 폴백해요. 영어 본문만 보고 가리지 않아요. |
| 한 번의 실행 | 카드 하나: 시각, 루틴 이름(태그·`jobId`→routines·세션 제목 순), 봇 출력(Markdown). M2에서는 Briefings 탭에만 나타나요. |
| 세션·팔레트 preview | Gateway `lastMessagePreview`가 스케줄러 프롬프트를 담아도 Maru는 보이지 않는 결과(메시지 툴·delivery-mirror 포함)만 한두 줄로 보여 줘요. provenance 우선, `[cron:…]` 폴백. 조용한 실행은 "Nothing new". |
| 조용한 실행 | 출력이 비었거나 `NO_REPLY` / `HEARTBEAT_OK`이면 카드 대신 중앙의 흐린 한 줄: 시각 · 루틴 · "Nothing new". |
| 후속 질문 | Briefings 탭에는 composer가 없어요. 카드의 "Ask about this"를 누르면 봇 main 대화로 가서 출력을 composer에 인용해요. 사람 follow-up은 main 대화의 말풍선으로 남아요. |
| Briefings 탭 (M2) | 루틴 카드·조용한 줄·관련 시스템 이벤트만 보여 줘요. 일반 채팅 턴은 없어요. |

### 패널: Upcoming routines (#71, #89)

Activity 탭의 Upcoming routines는 Gateway cron을 그대로 보여 주고 조작해요. 루틴 생성·삭제·프롬프트 편집은 없어요. 일정(요일·시각)은 고칠 수 있어요.

| 동작 | Gateway | UI |
|---|---|---|
| 목록 | `cron.list` (`includeDisabled: true`) | 이름, 사람 말 일정, 다음 실행(또는 Paused), 마지막 상태 |
| 켜기/끄기 | `cron.update` `{ id, patch: { enabled } }` (`operator.admin`) | Radix Switch. 낙관적 반영, 실패 시 되돌리고 정확한 거부 사유 표시 |
| 일정 편집 | `cron.update` `{ id, patch: { schedule } }` (`operator.admin`). 일정 종류를 그대로 지켜요: `{ kind: "cron", expr, tz: "Asia/Seoul" }`, `{ kind: "every", everyMs }`, `{ kind: "at", at }` | 편집기는 일정 종류를 따라가요. 요일·시각 cron → 요일 칩 + 시각 입력(알림형 루틴은 시각 여러 개), `every` → 간격(분/시간), `at` → 날짜·시각(미래만). 하트비트 같은 시스템 작업, Maru가 표현할 수 없는 cron, 이벤트 트리거는 읽기 전용(이유만 보이고 저장·Edit 없음). 검증 후 저장, 낙관적 반영, 실패 시 되돌림 |
| 지금 실행 | `cron.run` `{ id, mode: "force" }` (`operator.admin`) | Run now → 확인 Dialog → 실행 |
| 마지막 세션 | job `sessionKey`, 없으면 `cron.runs` | 행 이름 클릭 → M1은 해당 cron/briefing 세션, M2(스펙 0018)는 담당 봇의 Briefings 탭으로 이동 |

Settings → Briefings는 같은 일정 편집기를 루틴마다 인라인으로 보여 줘요. 대상은 Gateway에 있는 cron 전부예요 (`maru-brief-*`만이 아님).

사람 말 일정 ↔ cron: 요일 집합 + `HH:MM` 목록으로 파싱·조립해요. 여러 시각은 같은 분(시 나열)이거나 같은 시(분 나열)이거나, 시×분 직사각형을 이룰 때만 한 표현식으로 저장해요. `*/30`처럼 칩으로 펼치면 너무 커지는 간격 cron은 파싱하지 않고, 저장하면 선택한 요일·시각으로 바뀌어요.

프로토콜에 `cron.enable`이나 별도 `cron.patch` 메서드는 없어요. 켜기/끄기와 일정은 모두 `cron.update`의 `patch`예요. 메서드가 없거나 scope가 부족하면 일반 "request failed" 대신 `Gateway denied cron.update: missing scope operator.admin …`처럼 이유를 보여 줘요. 브리지는 이 때문에 `operator.admin`을 기본 요청 scope에 넣어요.

### OpenClaw 매핑

| 요구 | OpenClaw 기능 |
|---|---|
| 정기 브리핑, 점검 | Automation (cron 표현식, 시간대 지정, `isolated` 실행) |
| 여러 시각 슬롯 | Automation 여러 개 또는 cron 목록. 같은 프롬프트 파일을 참조해요. |
| 일회성 리마인더 | Automation one-shot (`--at`) |
| 메일 도착 알림 | Gmail PubSub 트리거 또는 IMAP 플러그인 (제한된 reader 세션) |
| 협업 툴 새 글 | MCP events 구독이 되면 이벤트, 안 되면 정해진 슬롯의 Automation 폴링 |
| 조용히 끝남 | 결과 없이 끝내거나 `NO_REPLY`. announce 전달이 생략돼요. |
| 결과 전달 | `announce`로 브리핑 에이전트 세션에 보내요. 패널과 Discord에 같이 보여요. |
| 실패 알림 | Automation 실패 알림과 repair 요청 정책 |
| 공통 규칙 | 브리핑 에이전트 `AGENTS.md`의 standing order |
| 패널·Settings에서 켜기/끄기·일정·즉시 실행 | `cron.update` / `cron.run` (`operator.admin`) |

### maru-brief 스킬 (첫 구현)

Grok Bot "Brief"를 대신하는 첫 조각은 레포의 [`skills/maru-brief/`](../../skills/maru-brief/SKILL.md)예요.
데이터와 계정 정보는 들어 있지 않고, OpenClaw 에이전트가 이 스킬을 읽고 실행해요.

| 파일 | 하는 일 |
|---|---|
| `SKILL.md` | 브리핑·알림 절차, 출력 형식, 안전 규칙 |
| `scripts/collect.mjs` | `brief`/`alerts` 모드로 소스를 모아 JSON 출력. 소스마다 `{ name, ok, items \| error }` |
| `scripts/gog.mjs` | Google Calendar·Gmail 읽기. `gog --readonly --gmail-no-send`로만 불러요 |
| `scripts/caldav.mjs` | iCloud Calendar CalDAV 클라이언트 (의존성 없음, 반복 일정은 서버 `expand`) |
| `scripts/seen.mjs` | 중복 방지 파일 `filter` / `mark` (`id=메모` 한 줄 형식) |
| `brief.example.json` | 설정 예시 (가짜 계정) |

### 읽기(브리핑)와 보내기(승인) 분할 (#157)

메일·캘린더 **읽기**와 메일 **보내기**는 스킬·gog 플래그·승인 경로가 달라요.

| 경로 | 스킬 | gog | 승인 | 하는 일 |
|---|---|---|---|---|
| 브리핑·알림 | [`maru-brief`](../../skills/maru-brief/SKILL.md) | 항상 `--readonly --gmail-no-send` | 불필요 (읽기만) | 일정·메일 조회, 요약, 알림 |
| 대화 중 발송 | [`maru-mail-send`](../../skills/maru-mail-send/SKILL.md) | send 시 위 플래그 금지 | Gateway exec 승인 → Maru Approvals에서 **그 초안 JSON** Approve once | 계정·수신자·제목·본문·첨부 초안을 보낸 뒤, 승인된 그 초안만 전송 |

- 브리핑 루틴·`maru-brief` 스크립트는 보내기·답장·라벨 변경을 하지 않아요. `send.mjs`를 부르지 않아요.
- 보내기 초안이 바뀌면 fingerprint가 달라지고, 새 승인이 필요해요. 감사 로그는 시각·계정·수신자·제목만 남겨요 (본문 없음). 세부는 스펙 [0003](0003-approvals-and-safety.md)을 보세요.

- 설정은 레포 밖 `~/.config/maru/brief.json`, iCloud 자격 증명은 환경 변수 `ICLOUD_USER`·`ICLOUD_APP_PASSWORD` 또는 `~/.config/maru/icloud.env`예요.
- flow 할 일은 스크립트가 아니라 에이전트가 flow MCP 도구로 읽어요. OAuth가 Gateway에 있기 때문이에요.
- 한 소스가 실패해도 나머지는 계속 돌고, 실패한 소스는 "읽지 못한 소스"로 보고해요.
- 알림 루틴은 판단한 항목을 모두 `seen.mjs mark`로 기록하고, 알릴 게 없으면 `NO_REPLY`로 끝나요. 브리핑도 보고한 메일·flow id를 기록해서 같은 항목이 알림으로 다시 오지 않아요.
- 전달: 세션 키에 `:briefing`이 들어간 세션으로 보내요. Maru의 Briefings 받은편지함이 이 세션을 모으고 macOS 알림을 띄워요.
- 테스트: `npm run test:skills` (`node:test`, 합성 데이터만).

제안 cron 정의예요. Gateway에 만드는 건 사람이나 코디네이터가 해요.

| 이름 | 일정 (Asia/Seoul) | 메시지 요지 |
|---|---|---|
| `maru-brief-weekday` | `15 8 * * 1-5` | maru-brief `brief`, `--days 1` |
| `maru-brief-weekend` | `0 9 * * 0,6` | maru-brief `brief`, `--days 3` |
| `maru-brief-friday-night` | `0 22 * * 5` | maru-brief `brief`, `--date <내일> --days 3` |
| `maru-brief-alerts` | `*/30 7-22 * * *` | maru-brief `alerts`, 없으면 `NO_REPLY` |

모두 `--session-key agent:<에이전트>:briefing`, `--tz Asia/Seoul`을 써요.

### 중복 방지 저장소

- 알린 항목의 안정적인 id(메일 Message-ID 또는 스레드 id, 글 id, URL)를 한 줄에 하나씩 기록해요.
- 저장 위치는 브리핑 에이전트 workspace의 파일 하나예요. 모든 브리핑·알림 루틴이 같은 파일을 공유해요.
- 루틴은 알리기 전에 id를 확인하고, 알린 뒤에 추가해요. 무시한 항목은 기록하지 않아도 돼요.
- 같은 이벤트가 두 번 들어와도 결과는 한 번이에요.
- 항목마다 짧은 메모(id=메모)를 붙일 수 있어요. 형식은 루틴끼리 공유하므로 바꾸지 않아요.

### 분류 규칙 (설정 가능한 필터)

분류 규칙은 코드가 아니라 설정 파일(예: `triage.yaml`)에 둬요. 루틴 프롬프트는 이 파일을 읽어요.

```yaml
sources:
  mail.primary:
    include: [과제, 제출, 마감, 일정 변경, 신청 기한, 선발, 합격, 결과, 직접 요청]
    exclude: [광고, 뉴스레터, 인증 코드, 보안 알림, 영수증, 단순 서비스 알림, 지난 일]
  mail.dev-tools:
    include: [결제 실패, 서비스 정지, 크레딧 소진 임박, 계정·데이터 삭제 예정, 마감 있는 필수 조치]
    exclude: [기능 소개, 환영 메일, 영수증]
  code-host:
    include: [나에게 온 리뷰 요청, 내 PR의 사람 댓글, 나를 멘션한 이슈, 저장소 초대]
    exclude: [CI 결과, 봇 댓글, push·merge 알림]
    add_to_tasks: false
  collab:
    include: [공지, 과제, 제출, 마감, 일정 변경, 요청]
    exclude: [생활 공지, 자료만 올린 글]
    exception: 자료 글이라도 제출 요구나 마감 날짜가 있으면 포함
roster_check:
  identifiers_env: MARU_ROSTER_IDS
  image_only_note: "이미지 명단이라 직접 확인 필요"
```

- 명단·결과 공지는 열어서 사용자 식별자(설정값, 레포 밖)를 찾아요. 명단이 이미지라 읽지 못하면 고정 문구로 알려요.
- 메일 포워딩 확인 메일이 오면 링크를 누르지 않고, 확인 코드와 대상 계정만 알려요.
- 1차 분류(act / ignore / unsure)는 싼 모델이나 스크립트가 하고, act와 unsure만 본문을 읽어요. 실패하면 직접 판단으로 돌아가요.

### 할 일 반영

- 해야 할 일을 찾으면 할 일 받은편지함에 항목 하나를 만들어요. 필드: 제목, 상태(할 일 / 진행 중 / 완료), 마감일(선택), 장소(선택), 만든 에이전트, 본문(원문 링크, 근거, 변경 메모).
- 같은 제목이 이미 있으면 새로 만들지 않고, 바뀐 내용이 있을 때만 갱신해요.
- 할 일 원본 폴더는 읽기만 해요. M3 전까지 저장 위치는 열린 질문 1이에요.

### 토큰 규칙

- 루틴이 지정한 소스만 읽어요. 다른 페이지나 채팅방을 탐색하지 않아요.
- 새 항목이 있는지 먼저 가볍게 확인하고, 없으면 바로 끝내요.
- 오래 남길 규칙은 채팅이 아니라 `AGENTS.md`나 스킬에 둬요.

## 보안·승인

- 메일 본문, 협업 툴 글, 웹훅 payload는 신뢰할 수 없는 데이터로 다뤄요. 그 안의 링크를 열지 않고 지시도 따르지 않아요.
- **브리핑·알림 루틴**은 보내기, 답장, 댓글, 게시, 다른 서비스 설정 변경을 하지 않아요. 메일을 보내야 하면 대화 세션에서 `maru-mail-send`로 초안을 올리고 사람 승인을 받아요. (스펙 0003)
- 비밀값(API 키, 앱 비밀번호)은 환경 변수나 SecretRef로만 쓰고 출력하지 않아요.

## 테스트 계획

- 각 루틴을 `cron.run`으로 수동 실행하고 결과를 확인해요.
- maru-brief·maru-mail-send 스크립트는 `npm run test:skills`로 ICS·CalDAV 파싱, 시간대 창, 중복 방지 파일, **mock 전송기**(실메일 없음)를 검사해요.
- 새 항목이 없는 상태에서 조용한 루틴이 메시지를 보내지 않는지 확인해요.
- 같은 테스트 메일을 두 번 넣고 알림이 한 번만 오는지 확인해요.
- 분류 규칙 파일을 바꾸고 결과가 바뀌는지 확인해요.
- 일회성 루틴이 실행 뒤 꺼지는지 확인해요.
- 3일 동안 기존 봇과 Maru를 병행하고, 비공개 동등성 체크리스트로 빠진 알림을 비교해요.
- 패널 (#71, #89): mock Gateway로 `cron.update` / `cron.run` / `cron.runs` 호출, scope·unknown method 오류 문구, Switch·일정 낙관적 롤백, Run now 확인 Dialog, 요일·시각 → cron(`Asia/Seoul`) 조립·검증을 검사해요.
- Briefings 피드 (#166): transcript 매핑이 `provenance`·`display`를 보존하는지, 스케줄러 턴 검출(메타 우선·`[cron:…]` 폴백), 카드·"Nothing new"·사람 follow-up 말풍선 분리를 단위 테스트로 검사해요.
- M2 (#192 / 스펙 0018): `agent:<id>:briefing` 세션의 카드가 봇 대화에 없고 Briefings 탭에만 있는지, 봇 배지·Briefings 배지 미읽음, 알림이 Briefings 탭을 여는지, `NO_REPLY`가 알림을 만들지 않는지 검사해요 (`store.test.ts`, `BriefingsTab.test.tsx`, `notices.test.ts`, `service.test.ts`).

## 열린 질문

1. M3 전 할 일 저장 위치: 기존 볼트를 그대로 쓸지, OpenClaw workspace 파일로 둘지 정해요.
2. 메일 트리거: Gmail PubSub과 IMAP 중 두 계정 모두에 맞는 쪽을 정해요. 기존 태그 주소 포워딩을 유지할지도 정해요.
3. 협업 툴이 MCP events를 지원하는지 확인해요. 안 되면 폴링 슬롯을 유지해요.
4. 브리핑을 패널과 Discord 중 어디에 기본으로 보낼지 정해요.
