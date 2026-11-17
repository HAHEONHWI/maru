---
name: maru-jobs
description: Write and update orchestrated job records under work/jobs so every Maru client shows live work (local agents, cloud agents, CI/PR). Use when launching background or tmux agents, Cursor Cloud Agents, or GitHub Actions/PRs the bot waits on.
---

# maru-jobs

Keeps one JSON job record per orchestrated task in the bot workspace at `work/jobs/<id>.json` (spec 0021). Maru Desktop merges these with native Gateway process, subagent, and cron sources.

Script folder: the `scripts/` next to this file. `$SKILL` is this folder's path.

## Safety

- Never put secrets, tokens, cookies, or personal host paths in job records.
- Progress lines stay short and redacted. Log paths are relative workspace paths when possible.
- Adapters are optional. They use credentials already available in the environment (`gh`, Cursor agent APIs) and never commit those values.
- Fixtures and examples use synthetic ids (`test-box`, `example.com`).

## CLI

Dependency-free Node scripts (no npm install inside the skill).

```bash
node $SKILL/scripts/job.mjs start --id <id> --title "…" --kind local-agent [--where-kind gateway|node|cloud|unknown] [--where-label "gateway host"] [--session agent:<id>:main] [--agent <agentId>] [--progress "…"] [--url https://…] [--pr-url https://…] [--log-path work/jobs/<id>.log] [--stoppable] [--native-ref process:…] [--jobs-dir <dir>]
node $SKILL/scripts/job.mjs update --id <id> [--status running|waiting|blocked|queued] [--progress "…"] [--url …] [--pr-url …]
node $SKILL/scripts/job.mjs finish --id <id> --status done|failed|cancelled [--progress "…"]
node $SKILL/scripts/job.mjs list [--status running] [--json]
```

Default `--jobs-dir` is `work/jobs` under the current working directory (the agent workspace). Override with `MARU_JOBS_DIR` or `--jobs-dir`.

## Launcher wrapper

Start a local coding agent in tmux (or a plain background process) and keep the job record updated from exit code:

```bash
node $SKILL/scripts/launch.mjs \
  --id 20261117-demo \
  --title "Demo local agent" \
  --engine claude \
  --prompt "…" \
  --cwd . \
  [--tmux-session maru-jobs] \
  [--no-tmux]
```

- With tmux: creates window `maru-jobs:<id>`, pipe-pane log to `work/jobs/<id>.log`, writes `running`, then watches the pane; on exit writes `done` (0) or `failed`.
- `--no-tmux`: runs the command in the background with a log file and the same status updates.
- Engines: `claude` → `claude`, `cursor` → `cursor-agent`. Prompt is passed after `--`.

## Optional adapters

Documented helpers only; skip when credentials are missing.

### Cursor Cloud Agents

```bash
node $SKILL/adapters/cursor-cloud.mjs sync --id <job-id> --agent-id <cloud-agent-id>
```

Uses `cursor-agent` / Cursor cloud CLI when present (`CURSOR_CLOUD_AGENT` override). Polls status and updates the job record (`cloud-agent` kind, links when the tool prints a URL). Exits 0 when the agent is terminal.

### GitHub Actions / PR

```bash
node $SKILL/adapters/github.mjs sync --id <job-id> --repo owner/name --run-id <id>
node $SKILL/adapters/github.mjs sync --id <job-id> --repo owner/name --pr <number>
```

Uses `gh` with the user's existing auth. Updates status and `prUrl` / `url`. Never prints tokens.

## When to use

1. Before a long local/cloud/CI wait, `start` a job (or use `launch.mjs`).
2. While working, `update` progress occasionally (at least before the Desktop stale TTL, default 15 minutes).
3. On completion, `finish` with the terminal status.
4. Prefer this over ad-hoc notes in chat so every Maru device sees the same live card.
