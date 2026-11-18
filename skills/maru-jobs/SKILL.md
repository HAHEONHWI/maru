---
name: maru-jobs
description: Write and update Worker records under work/jobs so every Maru client shows live Workers (local agents, cloud agents, CI/PR). Use when launching background or tmux agents, Cursor Cloud Agents, or GitHub Actions/PRs the bot waits on. Present these to humans as Workers; the CLI package name stays maru-jobs.
---

# maru-jobs (Workers)

Keeps one JSON **Worker** record per orchestrated task in the bot workspace at `work/jobs/<id>.json` (spec 0021). Maru Desktop merges these with native Gateway subagent and cron sources and shows them as Workers (inline rows + Worker pane). Write a record only for work handed to another agent or system (a local or cloud agent, CI, a PR); the bot's own shell commands are not Workers.

Script folder: the `scripts/` next to this file. `$SKILL` is this folder's path.

## Safety

- Never put secrets, tokens, cookies, or personal host paths in Worker records.
- Progress lines stay short and redacted. Log paths are relative workspace paths when possible.
- Adapters are optional. They use credentials already available in the environment (`gh`, Cursor agent APIs) and never commit those values.
- Fixtures and examples use synthetic ids (`test-box`, `example.com`).

## CLI

Dependency-free Node scripts (no npm install inside the skill). Commands still use `maru-job` / `job.mjs`; product language is **Workers**.

```bash
node $SKILL/scripts/job.mjs start --id <id> --title "…" --kind local-agent [--where-kind gateway|node|cloud|unknown] [--where-label "gateway host"] [--session agent:<id>:main] [--agent <agentId>] [--progress "…"] [--url https://…] [--pr-url https://…] [--log-path work/jobs/<id>.log] [--stoppable] [--native-ref session:…] [--jobs-dir <dir>]
node $SKILL/scripts/job.mjs update --id <id> [--status running|waiting|blocked|queued] [--progress "…"] [--url …] [--pr-url …]
node $SKILL/scripts/job.mjs finish --id <id> --status done|failed|cancelled [--progress "…"]
node $SKILL/scripts/job.mjs list [--status running] [--json]
node $SKILL/scripts/job.mjs reconcile [--jobs-dir <dir>]
```

`reconcile` settles tmux Workers whose supervisor is gone: a closed window finishes the record as `done`, an exited agent as `done` or `failed` by its exit code, and a Claude Code session whose last turn ended as `done`. It also refreshes a Claude Worker's `transcript`. The launcher runs it before each launch; run it from a heartbeat or cron on the Gateway host to settle Workers sooner.

Default `--jobs-dir` is `work/jobs` under the current working directory (the agent workspace). Override with `MARU_JOBS_DIR` or `--jobs-dir`.

`start` for `local-agent` / `terminal` declares `capabilities` and a `control` file channel at `work/jobs/<id>.control.json` so Desktop can steer/stop.

## Launcher wrapper

Start any agent CLI in tmux (or as a plain child process) under a supervisor that keeps the Worker record live and applies Desktop's follow-ups, stop, and release from the control inbox:

```bash
node $SKILL/scripts/launch.mjs \
  --id 20261117-demo \
  --title "Demo local agent" \
  --engine claude \
  --prompt "…" \
  --cwd . \
  [--bin /path/to/any-agent-cli] \
  [--agent <agentId>] [--session agent:<id>:main] \
  [--tmux-session maru-jobs] \
  [--runs-root ~/.maru/runs|none] \
  [--no-tmux] \
  [--wait]
```

- The CLI starts the supervisor in the background and returns once the agent runs. With a systemd user manager it runs as its own transient unit (`systemd-run --user --collect -p KillMode=none`), so cleaning up the caller's process group or cgroup does not kill it; otherwise it is a detached child. `--wait` runs the supervisor in the foreground until the agent exits.
- The record carries `instruction` (the prompt), `engine`, and a redacted `output` tail (escape codes stripped, credential-looking lines replaced with `[redacted]`), refreshed about once a second. Maru shows them as the Worker's conversation.
- Claude Code (`--engine claude`, including a `--bin` wrapper script that execs Claude Code, or any `--bin` named `claude`) starts with `--session-id <uuid>`, which the record keeps as `claudeSessionId`. The supervisor reads that session's JSONL under `CLAUDE_CONFIG_DIR` and `~/.claude` `/projects/` (a wrapper may set its own config dir) and keeps the record's `transcript` in step: prompts, replies, and one row per tool call with its outcome. When the latest turn ends (`stop_reason: end_turn`) the Worker is `done`; a follow-up opens it again. Other engines have no transcript, so Maru shows their terminal.
- With tmux: window `maru-jobs:<id>` and `attach: { kind: "tmux", target }`. The launcher also registers the window as a spec 0005 run under `--runs-root` (default `MARU_RUNS_ROOT`, else `~/.maru/runs`; `none` turns it off) with `notify=0`, and pipes the output to that run's `tty.log` (`work/jobs/<id>.log` links to it). Maru lists the run at that location, so Take control opens it in a terminal pane. Point `--runs-root` at the root set for this machine in Settings → Workspaces (remote hosts default to `~/dev/maru-runs`).
- With `--no-tmux`: the agent is the supervisor's child; follow-ups are written to its stdin, one line each.
- Control actions: `steer` → `tmux send-keys` (or stdin), `stop` → kill the window or the child and `finish` as `cancelled`, `release` → ack. The agent exiting finishes the record as `done` (or `failed` on a non-zero exit without tmux).
- Engines: `claude` → `claude`, `cursor` → `cursor-agent`. `--bin` runs any other CLI; `--engine` then only names it. The prompt is passed after `--`.

## Optional adapters

Optional helpers; skip them when the credential is missing. Each `sync` pass first applies Desktop's control requests from `work/jobs/<id>.control.json`, then mirrors the provider into the Worker record. `watch` repeats `sync` every `--every` seconds (default 30, at least 5) until the Worker is done, failed, or cancelled. Run `watch` (or `sync` from a cron) on the Gateway host, in the bot workspace, so Maru's follow-ups reach the provider.

The record declares `control: { kind: "provider", … }`, and the adapter creates the inbox file first: the Gateway lets Maru clients rewrite existing workspace files only (`sessions.files.set`).

### Cursor Cloud Agents

```bash
CURSOR_API_KEY=… node $SKILL/adapters/cursor-cloud.mjs watch --id <job-id> --agent-id <cloud-agent-id> [--title "…"]
```

- Uses the Cloud Agents API (`https://api.cursor.com/v1/agents/…`) with the user's own API key from `CURSOR_API_KEY` (Bearer). The key is never written to the record or printed. `CURSOR_API_BASE` overrides the host for tests.
- Status comes from the agent's latest run (`CREATING` → queued, `RUNNING` / `WAITING_FOR_BACKGROUND_WORK` → running, `FINISHED` → done, `CANCELLED` → cancelled, `ERROR` / `EXPIRED` → failed). The run's `result` becomes the Worker's `output`; the agent URL and the run's PR URL become links.
- Controls: `steer` → `POST /v1/agents/<id>/runs` (`delivery: "steer"` while a run is live, otherwise a follow-up run); `stop` → cancel the live run.

### GitHub Actions / PR

```bash
node $SKILL/adapters/github.mjs watch --id <job-id> --repo owner/name --run-id <id>
node $SKILL/adapters/github.mjs watch --id <job-id> --repo owner/name --pr <number>
```

- Uses `gh` with the user's existing auth. Never prints tokens.
- An Actions run is a `ci` Worker: status from `gh run view`; `rerun` → `gh run rerun` (`--failed` when it failed); `stop` → `gh run cancel`.
- A PR is a `pr` Worker: waiting while open (progress shows the check summary), done when merged, cancelled when closed; `rerun` re-runs the failed runs on the PR's head branch.

## When to use

1. Before a long local/cloud/CI wait, `start` a Worker (or use `launch.mjs`).
2. While working, `update` progress occasionally (at least before the Desktop stale TTL, default 15 minutes).
3. On completion, `finish` with the terminal status.
4. Prefer this over ad-hoc notes in chat so every Maru device sees the same live Worker.
