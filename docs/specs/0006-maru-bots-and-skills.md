# 0006. Maru Bot과 스킬

- 상태: draft
- 마일스톤: M1 (Grok 가져오기 변환), 공개 알파 (공유)
- 결정: [ADR 0004](../adr/0004-skills-first-and-maru-bots.md)
- 관련: 스펙 [0002](0002-routines-and-briefings.md)·[0003](0003-approvals-and-safety.md)·[0004](0004-memory-and-profile.md)·[0027](0027-maru-server.md)
- 갱신: 2026-11-22 Maru Server(ADR 0013, 스펙 0027) 기준. 이 스펙의 Gateway 방식은 각 절에 적은 대로 대체돼요.

## 목표

스킬을 Maru 기능 확장의 기본 단위로 삼아요. 에이전트를 **Maru Bot**으로 묶어 공유하고,
Grok Bot에서 만든 봇을 그대로 Maru Bot으로 가져와요.
OpenClaw Template 패키지, ClawHub 게시, `openclaw migrate` 제공자 플러그인은 없어졌어요 (스펙 0027 §1 항목 33, 70). 봇은 폴더이고, 그 폴더의 내보내기·가져오기는 아직 LATER예요. 아래 패키지 형식은 그때 쓸 제안의 기록이에요.

| 대상 | 형식 |
|---|---|
| 스킬 | Agent Skills (`SKILL.md` 폴더) |
| Maru Bot | 봇 폴더 (스펙 0027 §3.1). 공유용 패키지 형식은 아래 제안(`package.json` + `CLAW.md`, `schemaVersion: 1`)이고 아직 LATER예요. |
| Grok Bot 가져오기·내보내기 | `grok-bot-export` JSON, `version: 1` |

## 사용자 스토리

- 나는 대화하다가 "이거 스킬로 만들어"라고 하면 스킬이 생기고, 승인하면 저장되길 원해요.
- 나는 잘 쓰는 에이전트를 Maru Bot으로 묶어 파일이나 링크로 친구에게 주고 싶어요.
- 나는 공유한 봇에 내 메모리, 대화 기록, 로그인, 비밀값이 절대 들어가지 않길 원해요.
- 나는 받은 Maru Bot을 Maru 앱에서 추가하고 싶어요.
- 나는 Grok Bot에서 쓰던 봇을 내보내기 파일 하나로 Maru Bot으로 옮기고 싶어요.
- 나는 Maru Bot을 Grok Bot 가져오기를 지원하는 다른 도구(Hermes 등)로도 옮길 수 있길 원해요.

## 범위

| 포함 | 제외 |
|---|---|
| Maru Bot 패키지 구조와 Grok 대응표 (M1) | 여러 사람이 같은 봇과 대화하는 팀 공유 봇 |
| Grok 내보내기 → Maru Bot 변환 (M1) | x.ai 템플릿 링크 직접 읽기 (공개 형식 없음) |
| Maru Bot → `grok-bot-export` v1 내보내기 | Maru 전용 레지스트리 |
| 앱의 "Maru Bot으로 공유" 흐름 (공개 알파) | 설치한 봇 자동 업데이트 (Template에 없음) |
| 스킬 라이브러리 화면 (공개 알파) | 유료 배포 |

## 설계

### 층 나누기

| 층 | 담는 것 | Maru Bot에 포함 |
|---|---|---|
| 스킬 | 반복 절차 (어떻게) | 포함 |
| 지침 | 역할, 말투, 규칙 (`SOUL.md`, `AGENTS.md`) | 포함 |
| 자동화 | 정기 실행 (언제) | 포함, 꺼진 상태로 |
| 연결 | MCP 서버 선언 (무엇에 접근) | 선언만 포함, 인증 정보 제외 |
| 메모리 | 사용자 사실, 결정, 일지 | 제외 (스펙 0004) |
| 비밀값 | 토큰, 비밀번호, 웹훅 키 | 제외. 환경 변수 참조(`${NAME}`)만 |

### Maru Bot 패키지

```text
my-bot/
├── package.json            # (제안 형식) 봇 폴더를 가리키는 필드
├── CLAW.md                 # 앞부분 YAML = 설정, 본문 = 새 에이전트의 SOUL.md
├── BOOTSTRAP.md            # (선택) 첫 실행 안내: 연결할 앱, 켤 자동화
├── workspace/
│   └── AGENTS.md           # 규칙
└── skills/
    └── morning-brief/
        └── SKILL.md
```

- `package.json`의 `name`은 `@<게시자>/<slug>-maru-bot` 형태로 써요. `version`은 SemVer예요.
- Maru 앱이 쓰는 추가 정보(원본, 가져온 날짜 등)는 `CLAW.md`에 새 키를 만들지 않고 `package.json`의
  `maru` 필드와 스킬의 `metadata` 필드에만 둬요. 다른 도구가 이 값을 몰라도 패키지는 그대로 동작해요.
- 자동화는 모두 `enabled: false`로 넣어요. 받은 사람이 연결과 시간대를 확인한 뒤 켜요.

### Grok Bot ↔ Maru Bot 대응표

| Grok 내보내기 (`grok-bot-export` v1) | Maru Bot | 비고 |
|---|---|---|
| `name`, `title` | `agent.id`(slug), `agent.name`, `agent.identity.name` | |
| (봇 설명) | `agent.description` | 없으면 `instructions` 첫 문장 |
| `instructions` 중 성격·말투 | `CLAW.md` 본문 (`SOUL.md`) | |
| `instructions` 중 규칙·절차 | `workspace/AGENTS.md`, 반복 절차는 스킬 | 상태 보고(외부 알림) 블록은 버려요 |
| `skills[]` (`name`, `description`, `instructions`) | `skills/<slug>/SKILL.md` + `CLAW.md`의 `skills: - path:` | 같은 이름은 하나로 합쳐요 |
| `routines[]`, `trigger: schedule` | `automations[]` (`schedule: {cron, timezone}`, `session: isolated`, `message`, `enabled: false`) | `paused`와 상관없이 꺼진 상태 |
| `routines[]`, 이벤트 트리거 (email, webhook, Slack 등) | 변환하지 않아요. 이벤트 트리거는 아직 없어요 (스펙 0027 §1 항목 49, LATER) | 1:1이 안 되는 트리거는 `BOOTSTRAP.md`에 남기고 이유를 적어요 |
| `routines[].skills` | 자동화 `message`에 스킬 이름 명시 | |
| `apps[]` 중 `mcp_url` 있는 것 | `mcpServers` (URL만, 토큰 자리는 `${ENV}`) | 쿼리 문자열의 키는 지워요 |
| `apps[]` 나머지 | `BOOTSTRAP.md`의 "연결할 앱" 목록 | |
| `memories`, `user_facts` | 넣지 않아요 | 비공개 가져오기는 스펙 0004 |
| 대화 기록, 로그인, 컴퓨터 | 넣지 않아요 | Grok 템플릿과 같은 규칙 |

### Grok 가져오기

- 파싱은 `packages/memory-import`의 `grok-bot-export` v1 파서를 그대로 써요. 형식을 새로 정의하지 않아요.
- 봇 하나에서 결과가 두 개 나와요.
  1. **비공개 결과물**: 메모리, 사용자 사실, 일지 (스펙 0004 절차). 서버 비공개 폴더에만 둬요.
  2. **Maru Bot 패키지**: 위 대응표의 공유 가능한 부분. 비밀값 검사를 통과해야 만들어져요.
- 마이그레이션 제공자 플러그인은 없어졌어요 (스펙 0027 §1 항목 33, 70). M1에서는 기존 CLI에 `--maru-bot <폴더>`
  출력만 더해요. 봇은 그 폴더를 그대로 봇 폴더로 옮겨 등록해요 (스펙 0027 §1 항목 34).
- 같은 내보내기를 다시 가져와도 결과가 같아야 해요 (파일 순서, 날짜 정규화 고정).

### Grok 형식으로 내보내기

- `maru bot export <패키지> --format grok-bot-export`로 `version: 1` JSON 한 파일을 써요.
- `name`, `instructions`(SOUL + AGENTS), `skills`, `routines`(자동화의 cron·시간대), `apps`(MCP URL)만 채워요.
  `memories`, `user_facts`는 빈 배열이에요.
- Hermes `import-agent grok-bot`으로 읽히는지를 호환 기준으로 삼아요.

### 공유 흐름

1. 에이전트 메뉴의 **Maru Bot으로 공유**를 누르거나, 채팅에서 "이 봇 공유용으로 만들어"라고 해요.
2. 에이전트가 위 패키지 형식으로 비공개 초안을 만들어요. 역할, 입력, 작업, 출력,
   권한 범위를 적고, 개인 맥락은 빼요.
3. 검토 카드에 실제로 들어갈 파일, 스킬, MCP, 자동화 목록과 각 내용이 보여요. 수정은 채팅으로 요청해요.
4. 패키지를 만들기 전에 검사해요: 비밀값 패턴 (`memory-import`의 `secrets` 재사용), 홈 디렉터리 경로,
   내부 호스트 이름, 이메일 주소, 학교·실명 같은 개인 식별자. 하나라도 걸리면 만들지 않아요.
5. 공유 방법을 골라요.
   - **파일**: 결정적인 `.tgz` (같은 입력이면 같은 바이트).
   - **링크**: **Maru Bot 전용** 공유 경로에 `.tgz`와 미리보기 페이지를 올려요. 노트·HTML 공개 공유(FUTURE F1)와는 다른 길이에요. 언제든 끊을 수 있어요.
   - **공개 저장소 게시** (선택): 없어졌어요. ClawHub 게시는 스펙 0027 §1 항목 33에서 DROP이에요.
6. 받은 사람은 Maru 앱의 **Maru Bot 추가**로 새 에이전트를 만들어요 (`bot.create`). `openclaw templates add`는 없어졌어요 (스펙 0027 §1 항목 33). 같은 봇을 다시 추가하면 에이전트가 하나 더 생겨요.

### 스킬 라이프사이클

- **만들기**: 채팅에서 요청하거나, 같은 절차를 세 번 이상 반복하면 Maru가 스킬로 만들자고 제안해요.
  저장은 승인 후에만 해요.
- **형식**: 표준 frontmatter(`name`, `description`)만 필수예요. 설명이 스킬을 고르는 기준이라 "언제 쓰는지"를
  꼭 적어요.
- **보관**: 서버 Git에 버전으로 남겨요. 봇 사이에 겹치는 스킬은 공유 스킬 폴더에 하나만 두고 에이전트별 허용
  목록으로 나눠요 (스펙 0004 6단계).
- **라이브러리 화면**: 출처(내가 만듦 / 가져옴 / 서드파티), 사용 횟수, 마지막 사용일을 보여 줘요. 30일 넘게 안 쓴
  스킬은 정리를 제안해요.

## 보안·승인

- 서드파티 스킬과 Maru Bot은 기본으로 꺼져 있어요. 추가할 때 신뢰 경고와 스킬별 권한 동의를 각각 따로
  받아요. 봇을 승인해도 그 안의 스킬이 자동 승인되지 않아요. 플러그인은 없어졌어요 (스펙 0027 §1 항목 70).
- 받은 봇의 스크립트는 권한 모드와 승인으로 제한해요. 루프에는 샌드박스가 없어요 (스펙 0027 §2.6). 파일 접근은 기본으로 봇 폴더 안으로 제한해요.
- 공개 스킬 레지스트리에서는 `SKILL.md` 몇 줄로 키를 빼 가는 악성 스킬 사례가 있었어요. "설치 전 이 명령을
  실행하세요" 같은 지시를 담은 스킬은 경고로 표시해요.
- 게시, 링크 공개, 공유 철회는 감사 기록에 남겨요 (스펙 0003).

## 테스트 계획

- 합성 Grok 내보내기(테스트 fixture)를 변환해 `CLAW.md`가 `schemaVersion: 1` 구조를 지키는지 확인해요.
- 변환 결과에 fixture의 가짜 토큰·비밀번호가 한 글자도 없는지 확인해요.
- 같은 입력을 두 번 변환해 `.tgz` 바이트가 같은지 확인해요.
- Maru Bot을 `grok-bot-export` v1로 내보낸 뒤 다시 가져와 스킬·자동화 수가 같은지 확인해요 (왕복 테스트).
- 패키지 형식은 우리 스키마 검사기로 확인해요. `openclaw templates validate`와 `templates add --dry-run`은 없어졌어요 (스펙 0027 §1 항목 33).
- 공유 전 검사에 개인 경로나 이메일을 넣은 패키지가 거부되는지 확인해요.

## 결정된 질문

1. **OpenClaw Templates 정식 시점** — 아직 정하지 않아요. 그전까지는 Maru가 공개된 스키마대로 직접 만들고
   검사해요. (ADR 0004)
2. **Grok 이벤트 루틴** — OpenClaw hooks·webhooks로 **자동 변환**해요. 1:1이 안 되면 `BOOTSTRAP.md`에 남기고
   이유를 적어요.
3. **링크 공유** — 봇 패키지(`.tgz` + 미리보기)를 나누는 길이에요. 노트·문서 공개 공유(FUTURE F1)와 **합치지
   않아요**.

## 열린 질문

1. 공개 저장소 게시는 없어졌어요 (스펙 0027 §1 항목 33). 봇 폴더를 어떻게 나눌지는 스펙 0027의 LATER 항목을 따라요.
2. OpenBot ZIP 같은 다른 Grok 가져오기 형식도 지원할지.
