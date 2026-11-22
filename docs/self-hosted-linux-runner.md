# Self-hosted Linux runner for CI `check`

> This is an operations note for the maintainer. Contributors do not need a runner: run `npm run check` locally.

The `check` job in `.github/workflows/ci.yml` runs on a repo-registered
self-hosted Linux x64 runner. Desktop builds stay on the Mac runners
([self-hosted-mac-runner.md](self-hosted-mac-runner.md)).

## When `check` runs

- Pushes to `main` and `v*` tags, and manual dispatch
  (`gh workflow run ci.yml --ref <branch>`).
- **Not on pull requests.** Agents and contributors run the same steps with
  `npm run check` before opening or updating a PR (see
  [AGENTS.md](../AGENTS.md)) and paste the result in the PR. To run CI on a
  branch anyway, dispatch it manually.
- `concurrency: ci-<ref>` with `cancel-in-progress: false`: the run in
  progress finishes, and a newer push to the same ref replaces only the run
  that is still waiting. Pushes that arrive faster than a run takes still
  produce a result about every run length.
- There is no PR title workflow; title rules live in the
  [commit-titles skill](../.claude/skills/commit-titles/SKILL.md).

## Labels

| Label | Purpose |
| --- | --- |
| `self-hosted` | Default Actions label |
| `Linux` | OS |
| `X64` | Arch |
| `maru-ci-linux` | Maru-specific selector for the CI `check` job |

The job uses `runs-on: [self-hosted, Linux, X64, maru-ci-linux]`. Custom labels
are declared in `.github/actionlint.yaml`.

## Host requirements

The current host is a shared Ubuntu 20.04 container (20 cores).

- Node comes from `actions/setup-node` (Node 24) via the repo's
  `.github/actions/setup-npm` composite. No global Node is needed.
- The host's g++ (9) cannot build `node-pty`, so `check` calls `setup-npm`
  with `ignore-scripts: "true"`: `npm ci --ignore-scripts`, then only Bun's
  postinstall (`node node_modules/bun/install.js`, which copies the prebuilt
  binary). No native addons are built and the Electron binary is not
  downloaded. `node_modules` is cached under a separate `noscripts` key.
- `shellcheck` and `actionlint` are installed at the pinned versions into
  `~/.local/bin` by `bash scripts/cloud-agent-setup.sh --tools-only`
  (idempotent; needs `curl`, `tar`, `xz`).
- `git`, `bash`, and `tmux` (some tests drive tmux) on `PATH`.

## Tests that need node-pty

Only `apps/desktop/src/main/runs/live-tmux.test.ts` uses `node-pty`. It is
opt-in (`MARU_TMUX_IT=1`) and imports `node-pty` only when enabled, so on the
Linux runner it reports as skipped. Run it on a Mac (or any host where
`node-pty` is built) with:

```bash
MARU_TMUX_IT=1 npx vitest run apps/desktop/src/main/runs/live-tmux.test.ts
```

## Register the runner

1. In the GitHub repo: **Settings → Actions → Runners → New self-hosted
   runner**, choose Linux x64, and follow the download / config commands.
2. When `config.sh` asks for labels, add `maru-ci-linux`.
3. Run it under a dedicated OS user and keep it running across logouts
   (`./svc.sh install && ./svc.sh start` where systemd exists, otherwise a
   `tmux` session that restarts `./run.sh`).
4. Confirm the runner shows **Idle** with the `maru-ci-linux` label.

## Security

- Only trusted events (`push` to `main` and tags, `workflow_dispatch`) run on
  this runner. Do **not** add `pull_request` or `pull_request_target`.
- The host is shared. The runner user should not have access to other users'
  data or to deploy credentials; `check` needs no secrets.
- Cache (`actions/cache`) is build acceleration only, never secret.

## Remove the runner

```bash
./svc.sh stop && ./svc.sh uninstall   # if installed as a service
./config.sh remove --token <removal-token-from-github-ui>
```

While no `maru-ci-linux` runner is online, `check` waits in the queue.
