# 0012. Lean runtime and agent byproduct cleanup

- 상태: draft
- 마일스톤: M1 이후 운영 품질
- 관련: 스펙 [0005](0005-background-runs.md), ADR [0005](../adr/0005-terminal-engine-and-run-attach.md)·[0008](../adr/0008-cleanup-safety-rules.md)

## 목표

Maru 데스크톱이 기본적으로 Hermes급으로 가벼워요. 유휴·활성 메모리를 줄이고, 에이전트 실행이 남긴 worktree·런 디렉터리·캐시·죽은 tmux 창을 안전하게 치워요. 이미 알고 있는 Claude Code / cursor-agent 런은 추가 설정 없이 열어 라이브로 볼 수 있어요. (라이브 New run / New terminal UI는 PR #103 범위)

## 자원

- 무거운 뷰(Settings, Memory, Runs 터미널/Ghostty, Markdown)는 쓸 때 로드해요.
- 로컬 런 목록은 런 루트 `fs.watch`로 갱신하고, 폴링은 백업(가시성·ssh)만 해요.
- 라이브 터미널 scrollback은 tmux가 들고, renderer는 짧게 유지해요. 끝난 런의 `tty.log`는 디스크에서 tail만 읽어요.
- 닫힌 터미널은 pty·viewer·WASM을 바로 버려요. 워처는 소스당 하나예요.

## Cleanup

- 후보: `.claude/worktrees/*`, 끝난 maru-run worktree, N일 지난 끝난 런 디렉터리, 그 안의 `node_modules`/빌드 캐시, 끝난 런의 죽은 tmux 창.
- 기본은 dry-run 목록(크기 포함). 삭제는 UI 확인 또는 CLI `--apply`.
- 안전 규칙은 ADR 0008. 테스트가 dirty/unpushed worktree와 running run 거절을 고정해요.
- Settings → Cleanup 패널과 `npm run cleanup`이 같은 엔진을 써요. 선택적 예약 자동 정리는 나이·크기 임계값을 따져요.

## 라이브 가시성

- main의 attach는 watching으로 시작해요. Activity / Runs에서 연 런은 바로 tty 스트림을 보여 줘요.
- New run / New terminal·멀티 로케이션은 PR #103. 이 스펙은 main 경로의 버퍼·워처·정리만 다뤄요.
