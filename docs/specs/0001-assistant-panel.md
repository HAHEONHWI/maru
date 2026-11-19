# 0001. 비서 패널

- 상태: draft
- 마일스톤: M1 (Grok Bot 대체); 대화·로스터 모델은 M2에서 [0018](0018-agent-first-conversations.md)로 갱신
- 이슈: #7, #192 (에이전트 우선 대화·봇 간 메시지)
- 관련: [PRODUCT.md](../PRODUCT.md) §5·§6, [ADR 0002](../adr/0002-foundational-decisions.md), 스펙 [0002](0002-routines-and-briefings.md)·[0003](0003-approvals-and-safety.md)·[0004](0004-memory-and-profile.md)·[0005](0005-background-runs.md)·[0018](0018-agent-first-conversations.md)

## 목표

Maru Desktop 안에서 OpenClaw Gateway의 비서와 대화하고, 여러 전문 에이전트의 작업과 결과를 한 패널에서 봐요.
지금 Grok Bot에서 봇마다 채팅방을 오가던 일을 패널 하나로 모아요.

## 사용자 스토리

- 나는 패널에서 비서실장 에이전트에게 말을 걸고, 답이 스트리밍으로 보이는 걸 원해요.
- 나는 일이 특정 도메인(예: 학업, 팀 프로젝트, 대회 준비, 브리핑, 소셜 트렌드)에 속하면 비서실장이 맞는 전문 에이전트에게 넘기길 원해요.
- 나는 전문 에이전트의 결과를 그 에이전트의 세션에서 바로 받고, 비서실장이 다시 전달하지 않길 원해요.
- 나는 파일(PDF, 이미지, 문서)을 붙여서 질문하길 원해요.
- 나는 백그라운드 작업이 돌고 있는지, 끝났는지, 실패했는지 패널에서 보길 원해요.
- 나는 승인 요청을 패널에서 바로 처리하길 원해요. (스펙 0003)

## 범위

| 포함 (M1) | 제외 |
|---|---|
| 에이전트(봇) 목록과 대화 | Web·iOS 패널 (M5·M6) |
| 채팅 송신, 스트리밍 수신, 중단 | 음성 입력 (M6) |
| 첨부 파일 업로드 | 타일 패인 레이아웃 (M2, 스펙 0013) |
| 백그라운드 실행 진행 표시 | 루틴 편집 UI (M1은 목록·켜기/끄기만, 스펙 0002) |
| 실행 단계와 서브에이전트를 대화 안에 표시, 서브에이전트에 후속 메시지 | |
| 승인 프롬프트 표시·처리 | 에이전트 **생성** UI (설정·템플릿으로 관리; **삭제**는 M2 스펙 0018) |
| 에이전트 상태 표시 | |

M2([0018](0018-agent-first-conversations.md)): 봇마다 대화는 `agent:<id>:main` 하나예요. 예전 Maru 채팅 목록(Previous chats / Recent)은 숨겨요. 사이드바는 핀 그리드 + 언핀 목록 로스터이고, 상태 집합은 idle · thinking · working · waiting · blocked · done예요.

## 설계

### 연결

- 패널은 Electron renderer에 있고, Gateway 연결은 main 프로세스가 `@openclaw/gateway-client`로 맺어요. renderer는 IPC로 이벤트만 받아요. 토큰은 main에만 있어요. (PRODUCT.md §4.4)
- 사용하는 Gateway 메서드: `sessions.list`, `sessions.create`, `sessions.subscribe`, `sessions.messages.subscribe`, `chat.send`, `chat.history`, `chat.abort`, `sessions.rewind`, `session.reactions.set`, `session.reactions.list`, `cron.list`, `cron.runs`, 승인 이벤트(`exec.approval.requested`, `plugin.approval.requested`)와 응답.
- `chat.send`는 `queueMode`(`steer` · `followup` · `collect` · `interrupt`)를 받을 수 있어요. Maru의 보이는 큐는 클라이언트가 소유하고, "Send now"만 `interrupt`(또는 abort 후 일반 송신)로 Gateway에 넘겨요. `chat.inject`는 `operator.admin` 전용이라 패널에서는 쓰지 않아요.
- 어느 창에서든 한 번 연 채팅은 앱이 켜져 있는 동안 `sessions.messages.subscribe`를 유지해요. 다른 채팅이나 Worker pane, 팝아웃 창을 열어도 구독을 풀지 않아요. pane 창마다 renderer store가 따로 있어서, 한 창이 다른 채팅을 열 때 구독을 풀면 아직 그 채팅을 보여주는 창이 새 답을 놓쳐요.
- 연결이 끊기면 지수 백오프로 다시 붙고, 다시 구독한 모든 채팅을 `chat.history`로 채워요(backfill). Gateway의 `chat.history`에는 seq 기준 조회가 없어서 최근 기록을 받아 id로 합쳐요.
- 채팅을 열 때 읽는 `chat.history` 응답은 transcript를 통째로 바꾸지 않아요. 요청이 진행되는 동안 도착한 live 메시지를 모아 두었다가 응답 위에 id로 합쳐요. 같은 id면 live 쪽을 남기고, live로만 온 메시지는 버리지 않아요. 그 밖에 응답에 없는 예전 행은 버려서 리셋된 채팅이 옛 기록을 끌고 다니지 않게 해요.

### 에이전트 구성과 라우팅

OpenClaw multi-agent(에이전트마다 workspace, `AGENTS.md`, 세션 저장소가 따로 있음)를 그대로 써요.

| 역할 | 하는 일 |
|---|---|
| 비서실장 (기본 에이전트, Chief of Staff) | 짧은 일반 작업은 직접 처리해요. 도메인이 분명하면 전문 에이전트에게 자기완결적인 브리프를 넘기거나, 그룹·조율이 필요하면 일을 나눠요. 메모리 기록도 직접 해요. |
| 전문 에이전트 (N개) | 자기 도메인만 맡아요. 결과는 자기 대화(`agent:<id>:main`)로 사용자에게 보고해요. **다른 봇에게 메시지를 보내거나 기다릴 수 있어요** (M2 스펙 0018; 이전 "서로 메시지하지 않아요" 규칙은 철회). |
| 브리핑 에이전트 | 정기 브리핑과 즉시 알림만 맡아요. 일반 대화 상대가 아니에요. (스펙 0002; 결과는 M2에서 담당 봇 대화의 카드로도 보여요) |

- 라우팅 표(도메인 → 에이전트 id)는 비서실장의 `AGENTS.md`에 둬요. 코드에 넣지 않아요.
- 위임은 OpenClaw sub-agent(`subagents.allowAgents`)로 해요. 답이 필요 없으면 비서실장은 위임한 뒤 상태를 묻거나 결과를 다시 전달하지 않아요. 봇 간 메시지·그룹(최대 6)이 필요하면 스펙 0018을 따라요.
- 패널은 위임이 일어나면 비서실장 대화에 "→ <에이전트>에게 넘김" 한 줄(또는 시스템 이벤트)을 보여 주고, 해당 봇에 읽지 않음 표시를 달아요.

### 화면

모양과 UI 동작의 기준은 [DESIGN.md](../../DESIGN.md)예요. 아래는 영역별 내용만 적어요.

- 왼쪽 (M2 스펙 0018): **봇 로스터**. 핀한 봇은 사이드바 너비에 맞춘 그리드, 나머지는 아래 목록. 이름·아바타·타이틀, 핀/언핀. 아바타에 상태(idle / thinking / working / waiting / blocked / done), 호버에 현재 행동. M1 동안은 에이전트 타일 그리드 + Recent 목록이어도 돼요. Recent와 "이전 채팅" 목록은 0018 착수 후 제거해요.
- 가운데: 선택한 봇의 **대화 하나** (`agent:<id>:main`). "New chat"은 같은 대화 안의 주제 구분선이에요. 메시지는 Markdown으로 렌더링하고 코드 블록은 구문 강조해요. 루틴 결과 카드·시스템 이벤트는 스펙 0018·0002.
- 오른쪽(접기 가능): Activity·Library·Subagents 탭(M2 레일은 스펙 0013). Activity에는 실행 중·최근 실행과 서브에이전트, 대기 중 승인, 다음 루틴 실행 시각이 있고, Library에는 대화에 오간 파일이, Subagents에는 열린 대화의 서브에이전트가 있어요.
- 스트리밍 중에는 도구 진행 상황(progress draft)을 한 줄로 보여 주고, 최종 답이 오면 바꿔요.
- Gateway `message` 도구로 “이 대화에 보낸” 답(transcript의 `provider: openclaw` / `model: delivery-mirror`, 또는 routeless `message(action=send)` + source-reply)은 일반 비서 말풍선으로 보여 줘요. 전달된 답 하나는 라이브(도구 결과·delivery-mirror·chat final)에서도, 다시 불러온 기록에서도 말풍선 하나예요. 같은 전달은 tool call id(없으면 공백·마크다운 기호를 무시한 텍스트)로 묶어요. `final: true` 전송 뒤 같은 턴의 일반 텍스트와 스트리밍 초안은 Gateway가 전달하지 않으므로 숨기고, `final: false` 진행 전송 뒤의 다른 최종 답은 그대로 보여 줘요. `NO_REPLY` · `HEARTBEAT_OK` · `Visible reply sent.` 같은 제어 토큰은 숨겨요. (이슈 #173)
- claude-cli 같은 CLI 에이전트의 기록에는 Gateway가 CLI 세션 파일에서 가져온 행(`api: "anthropic-messages"`, transcript 위치 없음)과 run마다 Gateway가 직접 쓴 최종 행(`api: "cli"`, 그 run의 텍스트 블록을 모두 이은 텍스트)이 함께 있어요. 답 말풍선은 run의 최종 행 하나만 보여 주고, 가져온 행은 도구 호출만 “Worked for” 단계로 써요. 도구 호출 사이의 중간 설명은 말풍선이 되지 않아요. 최종 행이 없는 run은 가져온 마지막 텍스트를 답으로 보여 줘요. 라이브로는 Gateway가 자기 행만 보내므로 라이브와 다시 불러온 기록이 같은 답을 보여 줘요. 사용자 행 없이 시스템 이벤트로 시작된 run의 답도 그대로 보여 주고, `NO_REPLY`는 숨겨요.
- OpenClaw가 사용자 역할로 넣는 내부 통지(비동기 명령 완료, 루틴·하트비트 wake, inter-session 메시지, 서브에이전트 완료, CLI resume 전문)는 사용자 말풍선이 아니라 접을 수 있는 시스템 이벤트 한 줄로 보여 줘요. `provenance`·`display: false`를 먼저 보고, 없으면 안정적인 텍스트 마커만 폴백해요. 다른 봇·세션에서 온 메시지는 보낸 봇 이름·아바타를 보여 줘요. (이슈 #190)

### 작업 과정과 서브에이전트

비서가 무슨 일을 하는지 대화 안에서 바로 보여 줘요.

- 실행 중에는 마지막 비서 답 아래에 "Working for 21s ›" 한 줄을 흐리게 보여 줘요. 시간은 실시간으로 올라가고, 끝나면 "Worked for 21s"로 바뀌어요. 누르면 접고 펼 수 있어요. 내부 이벤트(백그라운드 완료·루틴 틱 등)가 `NO_REPLY`로만 끝나면 단독 "Worked for" 대신 시스템 이벤트 줄에 "· handled silently"와 펼치면 보이는 작업 추적을 붙여요. 사용자가 시작한 턴이 조용히 끝나면 흐린 "No reply" 한 줄을 남겨요. 그룹 스레드에서는 Working for 줄을 그리지 않고, 일하는 봇마다 맨 아래에 타이핑 한 줄을 보여 줘요 (스펙 0018). (이슈 #223)
- 그 아래에 실행 단계(도구 호출)를 한 줄씩 보여 줘요. 기본은 접힌 상태이고, 펼치면 도구 입력과 출력을 코드 블록으로 보여 줘요. 실시간 단계는 `agent` 이벤트의 `item` 스트림에서, 지난 단계는 `chat.history`의 도구 호출·결과에서 가져와요.
- 실행이 서브에이전트(OpenClaw `sessions_spawn`)를 만들면 "Running N subagents" 묶음을 보여 줘요. 자식 하나당 한 줄로 색 점, 라벨, 현재 활동, 모델, 경과 시간, 진행 중 스피너 또는 완료 표시를 보여 줘요.
- 자식 세션은 `spawnedBy`(부모 세션 키)로 찾아요. 이벤트 프레임의 `spawnedBy`와 `sessions.list({ spawnedBy })`를 써요.
- 자식 세션은 왼쪽 목록에 넣지 않아요. 부모 대화의 서브에이전트 묶음과 오른쪽 패널에서만 열어요. 에이전트 상태와 읽지 않은 수도 최상위 세션만 세요.
- 서브에이전트가 하나라도 돌고 있으면 입력창 위에 "N subagents" 칩을 보여 줘요.
- 서브에이전트 줄을 누르면 오른쪽 패널의 "Subagents" 탭에서 그 자식 대화를 열어요. 뒤로 가기, 자식 라벨, 작업 지시(사용자 말풍선), 단계와 답이 보이고, 이벤트로 실시간 갱신돼요. 아래 입력창("Send follow-up with subagent.")은 그 자식 세션으로 보내요.
- 도구 입력·출력은 렌더링만 하고 실행하지 않아요. 긴 출력은 잘라서 보여 줘요.

### 메시지 큐

실행이 돌고 있는 동안에도 입력창은 열려 있어요. Enter/Send로 넣은 메시지는 바로 보내지 않고, 입력창 위 큐에 쌓여요 (Codex·Claude Code와 같은 패턴).

| 이름 | 내용 |
|---|---|
| 기본 | 실행이 끝나거나 실패·중단되면 큐 맨 앞 항목을 자동으로 보냄 |
| Send now | 지금 실행을 끊고 그 항목을 바로 보냄 (`chat.send` `queueMode: "interrupt"`, 또는 abort 후 송신) |
| 편집 | 큐 항목 텍스트를 그 자리에서 고침 |
| 순서 | 드래그 또는 키보드(↑/↓)로 바꿈 |
| 삭제 | 항목을 큐에서 뺌 |

- 큐는 세션 키마다 `localStorage`에 남겨서 새로고침 후에도 복구해요. 첨부 파일은 메모리에만 두고, 저장·복구 대상은 텍스트예요.
- 실행이 없을 때 Send는 지금처럼 바로 `chat.send`예요. Stop은 실행 중에만 보여요.
- Gateway 쪽 `followup` 큐는 쓰지 않아요. 편집·재정렬·삭제를 Maru UI가 맡기 위해서예요.

### 메시지 동작

메시지마다 Grok Bot·ChatGPT 수준의 동작을 붙여요. 모양과 키보드 동작은 [DESIGN.md](../../DESIGN.md)의 Message toolbar·Message shortcuts·Reply quote·Reaction chips 행을 따라요.

| 동작 | 대상 | 프로토콜 |
|---|---|---|
| 답장 | 전달된 모든 메시지 | `chat.send`의 `replyToId`. Gateway가 인용한 메시지 본문을 찾아 에이전트에게 함께 넘기고, 사용자 메시지의 `__openclaw.replyToId`·`replyToPreview`로 저장해요. Gateway id가 없는 메시지(전송 중, 대체 id)는 본문 앞에 Markdown 인용(`> …`)을 붙여 보내요. |
| 복사 | 모든 메시지 | 로컬. Markdown 원문(툴바 Copy 기본) 또는 서식을 뺀 일반 텍스트. `navigator.clipboard`는 앱 권한 처리기가 거부하므로 main의 `clipboard.writeText`를 preload IPC(`clipboard:write-text`)로 호출해요. 성공 시 Copied 피드백, 실패 시 짧은 토스트. |
| 수정 후 다시 보내기 | 사용자의 마지막 메시지 | `sessions.rewind({ entryId })`로 그 메시지 직전까지 되감은 뒤 `chat.send`. 새 첨부가 없으면 rewind 결과의 `editorAttachments`를 다시 보내요. |
| 다시 생성 | 마지막 사용자 메시지 뒤의 에이전트 답 | 그 질문으로 되감고 같은 본문과 답장 대상으로 다시 보내요. 별도 regenerate 메서드는 없어요. |
| 반응 | 전달된 모든 메시지 | `session.reactions.set` / `session.reactions.list`. Gateway는 연결에 인증된 사용자 프로필이 없으면 거절해요. 거절되거나 Gateway id가 없으면 이 기기에만(`localStorage`) 저장하고 "Only on this device"와 이유를 보여 줘요. |
| 인용한 메시지로 이동 | 답장한 사용자 메시지 | 로컬. 불러온 기록에 없으면 비활성화해요. |
| 시간 | 모든 메시지 | 마우스를 올리거나 포커스하면 시간, 툴팁에 전체 날짜. |

- 되감기는 지우기가 아니에요. OpenClaw는 이전 갈래를 `sessions.branches.list`로 남겨 둬요. 그래서 승인 흐름(PRODUCT.md §4) 대상이 아니에요.
- 실행 중이거나 Gateway에 연결되지 않았으면 수정·다시 생성은 숨겨요.
- 반응 목록은 누가 눌렀는지(프로필) 알려 주지만 Maru는 자기 프로필 id를 모르므로, "내 반응" 표시는 이 기기에서 누른 것만 알아요.

### 첨부

- 드래그 앤 드롭 또는 붙여넣기로 첨부해요. 파일은 main 프로세스가 Gateway로 올려요.
- 크기 제한은 Gateway와 맞춰 20MB예요. Cloudflare 요청 본문 100MB 제한(PRODUCT.md §5.1)보다 작게 둬요.
- 이미지 첨부는 전송 전 입력창과 보낸·받은 메시지에 미리보기로 보여 줘요. 보낸·받은 메시지(1:1·그룹, 사용자·봇 모두)에서는 텍스트 말풍선 **위**에 같은 정렬로 두며, 이미지가 1장이면 원본 비율을 유지해 말풍선 너비를 채우되 최대 높이(`--message-image-max-height`, 420px)를 넘거나 원본 크기보다 키우지 않아요. 여러 장이면 말풍선 너비를 쓰는 2열 그리드(홀수 마지막 장은 첫 칸에 단독 배치)로 그려요. 말풍선에는 텍스트와 이미지가 아닌 파일 칩만 남겨요. 이미지만 있는 메시지는 빈 말풍선을 그리지 않아요. 이름과 크기를 함께 적고, 이미지가 깨지면 타입 아이콘·이름 폴백으로 바꿔요. `loading="lazy"`로 불러오고, 메시지 이미지는 긴 변을 1440px(컬럼 @2x)로, 입력창·인라인 작은 썸네일은 144px로 줄여 메모리에 큰 비트맵을 남기지 않아요. 입력창 미리보기는 `URL.createObjectURL`로 만든 `blob:` URL을 쓰고, 제거·전송 때 revoke해요. MIME이 비어 있어도 확장자로 이미지인지 판단해요.
- 렌더러 CSP: `img-src`는 `'self' data: blob: https:`(원격 transcript 미리보기용; `http:`는 허용하지 않음), `connect-src`는 `'self' data: blob:`만 허용해요. object URL 썸네일에 `blob:`이 필요하고, 렌더러가 임의 호스트로 데이터를 보내지 못하게 `connect-src`에 `http(s):`를 넣지 않아요.
- Gateway가 노출하는 미리보기 소스를 붙어요: content 블록의 base64/`data:` URL, `http(s)` URL, 그리고 `__openclaw.media`·미디어 노트의 경로. Gateway는 보낸 이미지를 경로 없이 `media://inbound/<id>`(이름·크기·MIME 포함)로만 기록하므로, main이 ref를 엄격히 파싱한 뒤 연결된 Gateway의 `GET /__openclaw__/assistant-media?source=media://inbound/<id>`(operator bearer, Cloudflare Access 헤더 포함)에서 받아 앱 데이터 폴더의 캐시(파일당 40 MB, 전체 256 MB, 오래된 것부터 정리)에 두고 썸네일·열기·폴더 공개에 써요. Gateway가 원격이어도 같아요. 받지 못하면(연결 없음, 401/404) 칩으로 남아요. 봇이 보내는 파일도 같은 경로와 캐시를 써요. 세 가지 모양이 있어요: (1) 답 끝의 `MEDIA:<경로>` 지시 줄(코드 밖, 앞 공백 3칸 이하, 큰따옴표 허용)은 본문에서 지우고 `assistant-media?source=<경로>&sessionKey=<세션>`으로 받아요. 세션 키가 있어야 상대 경로와 `~/`가 세션 워크스페이스 기준으로 풀려요. (2) delivery-mirror 행의 `image` 블록은 `/api/chat/media/outgoing/<세션>/<id>/full` 경로를 그대로 받고, 이름은 `alt`를 써요. (3) 라이브 `message(action=send)`의 `media`·`mediaUrl(s)`·`attachments[].media`는 (1)과 같은 경로로 라이브 답에 붙여요. 이미지가 아닌 파일은 칩에서 열기와 저장(Save as…)을 할 수 있어요. 그 밖에 브라우저가 직접 열 수 없는 참조는 메타데이터만 칩으로 남기고, 로드 가능한 URL이나 이 기기의 절대 경로(`file://` 또는 `/…`)를 알 때만 썸네일을 그려요. 라이트박스는 원본 소스를, 원본이 없으면 main이 만든 2048px 렌디션을 보여줘요. 로컬 경로 읽기·열기·폴더 공개는 main/preload IPC(`local-files:*`)와 `webUtils.getPathForFile`만 쓰고, 렌더러가 임의 경로를 읽지 않아요. 히스토리를 다시 불러와도, 비서 답의 이미지도 같은 규칙으로 그려요.
- 이미지가 아닌 파일은 타입 아이콘(pdf·text/markdown·code·archive·audio·video·spreadsheet·document·generic)과 이름·크기가 있는 카드로 보여 줘요. 로컬 경로가 있으면 클릭으로 기본 앱에서 열고, 메뉴에서 폴더 공개를 할 수 있어요. `http(s)` 첨부는 시스템 브라우저로 열어요.
- 메시지 이미지에는 호버·포커스 때 이미지 오른쪽 위 모서리에 작은 한 줄 액션 바(Copy image, Save as…, Open in default app, Reveal file; 타일 너비 210px 이하에서는 `…` 메뉴 버튼 하나로 축약)와 우클릭 메뉴를 제공해 이미지 대부분을 가리지 않게 해요. 우클릭 메뉴 항목은 Copy image, Save image as…, Open in default app, Reveal file이에요. Copy image는 렌더러 `navigator.clipboard`(권한 거부) 대신 main의 `clipboard:write-image` IPC로 원본 이미지 비트맵을 복사해요: 로컬 경로·Gateway 미디어는 main이 직접(캐시 포함) 읽고, 그 밖에는 화면의 바이트를 넘기면 main이 `nativeImage`로 디코드해 PNG로 써요. 픽셀을 읽을 수 없는 원격 이미지만 링크를 복사하고 토스트로 알려요. 파일 이름은 복사하지 않아요.
- 썸네일을 누르면 Radix Dialog 라이트박스가 열려요. Esc로 닫고, 같은 메시지(또는 입력창)의 이미지끼리는 ←/→로 옮겨요. 맞춤(fit)·확대(zoom), Save as…, Copy image, Open in default app, Reveal file, alt 텍스트를 제공하고, 이미지를 우클릭하면 썸네일과 같은 메뉴가 열려요.

### 에이전트 상태

- 기존 셋업은 봇마다 외부 알림 채널로 상태를 보냈어요. Maru는 이걸 Gateway 세션 이벤트로 대체해요. 별도 외부 전송은 없어요.
- M2 로스터 상태 집합(스펙 0018): `idle` · `thinking` · `working` · `waiting` · `blocked` · `done`. M1 UI의 working / idle / needs-you / error 점은 이 집합으로 대응해요.
- 상태 문구·호버 행동에는 개인 데이터, 링크, 파일 내용을 넣지 않아요.

## 실시간 작업 보기

PRODUCT.md §4.9에 따라, 비서가 시작한 일은 전부 패널에서 실시간으로 보이고 조종할 수 있어요. 대상은 세 가지예요.

| 대상 | 보이는 곳 | 조종 |
|---|---|---|
| 채팅 실행 | 대화 안의 Working-for 트레이스와 도구 단계 | 중단 (`chat.abort`), 입력창 위 메시지 큐(끝날 때 자동 송신 · Send now) |
| OpenClaw 서브에이전트 | 활동 레일의 행 → 오른쪽 레일 상세 | 후속 지시 입력창, 중단 |
| Claude Code 백그라운드 실행 | 활동 레일의 행 → 라이브 터미널 (스펙 [0005](0005-background-runs.md#라이브-터미널)) | 터미널에 직접 입력, 중단 |

- 돌고 있는 항목은 모두 경과 시간, 지금 하는 일(현재 도구·단계 또는 터미널 마지막 줄), 그리고 열기·중단·지시 방법을 보여 줘요.
- 끝난 항목은 상태와 결과 첫 줄을 보여 주고, 열면 전체 결과로 가요.

## 보안·승인

- 승인 흐름과 감사는 스펙 0003을 따라요.
- 받은 메시지 안의 링크와 지시는 실행하지 않아요. 패널은 렌더링만 해요.
- renderer는 `contextIsolation`을 켜고, Gateway 토큰과 OAuth grant를 받지 않아요.

## 테스트 계획

- 홈 서버 Gateway에 연결해 비서실장에게 메시지를 보내고 스트리밍 답을 받아요.
- 도메인 질문 하나로 위임이 일어나고, 결과가 전문 에이전트 세션에만 한 번 나타나는지 확인해요.
- PDF 하나를 첨부하고 내용 요약을 받아요.
- 네트워크를 끊었다 붙인 뒤 빠진 메시지가 채워지는지 확인해요.
- 승인 요청 하나를 패널에서 거절하고 감사 기록을 확인해요.

## 열린 질문

1. 전문 에이전트 목록: 기존 봇 역할을 그대로 옮길지, 일부를 합칠지 정해요. (비공개 체크리스트 기준)
2. 결과 보고 경로: OpenClaw team preset은 전문 에이전트가 비서실장에게 결과를 돌려주는 모델이에요. 사용자 직접 보고와 봇 간 메시지(스펙 0018)를 프로토타입으로 확인해요.
3. Discord 채널에도 같은 에이전트를 바인딩할지 정해요.
4. 봇 삭제·로스터·그룹 세션 키 등 M2 세부는 스펙 0018 열린 질문을 봐요.
