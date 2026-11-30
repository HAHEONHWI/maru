# Self-hosted Linux runner for CI `check`

> This is an operations note for the maintainer. Contributors do not need a runner: run `npm run check` locally.

The `check` job in `.github/workflows/ci.yml` runs on a repo-registered
self-hosted Linux x64 runner. Desktop builds stay on the Mac runners
([self-hosted-mac-runner.md](self-hosted-mac-runner.md)).

## When `check` runs

- Pushes to `main` and `v*` tags, and manual dispatch
  (`gh workflow run ci.yml --ref <branch>`).
- Pull requests from branches of this repository, only while the repository
  is private. The job `if` needs `github.event.repository.private` and a head
  branch in this repository, so a fork pull request never reaches the runner.
  A push to `main` whose merge tree already passed in its pull request run is
  skipped (`scripts/ci-already-tested.sh`).
- Once the repository is public, pull requests run `pr.yml` (`PR checks`) on a
  GitHub-hosted runner instead: `npm run check` with the tests changed since
  the base branch. `PR checks` is skipped while the repository is private,
  because GitHub-hosted minutes are billed for private repositories and free
  for public ones. After that, every push to `main` runs the full check.
- `npm run check` runs with `MARU_CHECK_SKIP_TESTS=1` in CI, because the full
  suite runs right after it.
- Vitest orders test files by the duration it saw last time (longest first).
  `node_modules` is reinstalled on every run, so the job copies
  `node_modules/.vite/vitest` to and from `~/.cache/maru-ci/vitest` on the
  runner. Without that file the longest file can start last and hold the run.
- `concurrency: ci-<ref>`: a running check finishes, and a newer push replaces
  only the waiting run.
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

The runner lives in a Docker container on the maintainer's server, built from
GitHub's own runner image. The container has a generic hostname and its own DNS
settings, so a job log shows nothing about the machine underneath: no host
name, no search domain. Nothing of the host is mounted into it.

- Node comes from `actions/setup-node` (Node 24) via the repo's
  `.github/actions/setup-npm` composite. No global Node is needed.
- `check` calls `setup-npm` with `ignore-scripts: "true"`:
  `npm ci --ignore-scripts`, then only Bun's postinstall
  (`node node_modules/bun/install.js`, which copies the prebuilt binary). No
  native addons are built and the Electron binary is not downloaded.
  `node_modules` is cached under a separate `noscripts` key.
- `shellcheck` and `actionlint` are installed at the pinned versions into
  `~/.local/bin` by `bash scripts/cloud-agent-setup.sh --tools-only`
  (idempotent; needs `curl`, `tar`, `xz`).
- `git`, `bash`, and `tmux` (some tests drive tmux) on `PATH`.
- `make` and `g++`: the installer tests check that the build tools the server
  install needs are present.

## Tests that need node-pty

Only `apps/desktop/src/main/runs/live-tmux.test.ts` uses `node-pty`. It is
opt-in (`MARU_TMUX_IT=1`) and imports `node-pty` only when enabled, so on the
Linux runner it reports as skipped. Run it on a Mac (or any host where
`node-pty` is built) with:

```bash
MARU_TMUX_IT=1 npx vitest run apps/desktop/src/main/runs/live-tmux.test.ts
```

## Register the runner

The image adds what `check` needs to GitHub's runner image. Pin the tag to the
runner version you want to start from; the runner updates itself afterwards.

```dockerfile
FROM ghcr.io/actions/actions-runner:<version>
USER root
RUN apt-get update \
 && names="libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 libpango-1.0-0 libcairo2 libgtk-3-0 libx11-6 libx11-xcb1 libxcb1 libxext6 libxi6 libglib2.0-0 libdbus-1-3 libxss1 libxtst6" \
 && pkgs="" \
 && for name in $names; do \
      if apt-cache show "$name" >/dev/null 2>&1; then pkgs="$pkgs $name"; \
      elif apt-cache show "${name}t64" >/dev/null 2>&1; then pkgs="$pkgs ${name}t64"; \
      else echo "no apt package for $name" >&2; exit 1; fi; \
    done \
 && apt-get install -y --no-install-recommends tmux xz-utils ca-certificates make g++ $pkgs \
 && rm -rf /var/lib/apt/lists/*
ENV LANG=C.UTF-8
COPY --chmod=755 entrypoint.sh /usr/local/bin/maru-runner-entrypoint
USER runner
WORKDIR /home/runner
ENTRYPOINT ["/usr/local/bin/maru-runner-entrypoint"]
```

`entrypoint.sh` waits for the one-time registration, then runs the runner:

```sh
#!/bin/sh
cd /home/runner || exit 1
while [ ! -f .runner ]; do sleep 2; done
exec ./run.sh
```

1. Build the image and start the container. Give it a generic hostname, public
   DNS servers with an empty search list, a share of the machine, and no extra
   privileges:

   ```bash
   docker build -t maru-ci-runner .
   docker run -d --name maru-ci-runner --hostname maru-ci \
     --restart unless-stopped --cpus 6 --memory 8g --pids-limit 8192 \
     --security-opt no-new-privileges \
     --dns 1.1.1.1 --dns 8.8.8.8 --dns-search . \
     maru-ci-runner
   ```

   `no-new-privileges` keeps a job from using sudo, so a running job cannot
   install the Electron libraries above later. `TabStrip.layout.test.ts` skips
   when `ldd` reports a missing library. Rebuild this image to run that test.

2. Register it once, with a registration token from **Settings → Actions →
   Runners → New self-hosted runner** (or
   `gh api -X POST repos/<owner>/<repo>/actions/runners/registration-token`).
   Give the runner a generic name too; the name shows in every job log:

   ```bash
   docker exec -e RUNNER_TOKEN=<token> maru-ci-runner sh -c \
     './config.sh --unattended --url https://github.com/<owner>/<repo> \
        --token "$RUNNER_TOKEN" --name maru-ci-linux-1 --labels maru-ci-linux --work _work'
   ```

   The registration is stored in the container, so a restart of the container
   or of the machine goes straight back to work. Removing the container means
   registering again.
3. Confirm the runner shows **Idle** with the `maru-ci-linux` label.

Do not put the machine's name, address, or domain in the runner name, in a
label, in this repository, or in an issue or pull request.

## Security

- Only trusted events (`push` to `main` and tags, `workflow_dispatch`) run on
  this runner, plus same-repository pull requests while the repository is
  private. Do **not** add `pull_request_target`, and do not loosen the job `if`
  in `ci.yml`. `scripts/workflow-runners.test.mjs` fails when a workflow with a
  self-hosted `runs-on` has any other trigger, or takes `pull_request` without
  both the private-repository and same-repository conditions.
- A fork pull request runs the workflow files from its own branch, so it can
  edit a workflow to target this runner. Files in the repository cannot stop
  that. The repository settings must: **Settings → Actions → General → Fork
  pull request workflows** set to require approval for all external
  contributors, and never approve a run that touches `.github/` without reading
  it. With that setting every fork pull request waits for one click before
  `PR checks` runs. A runner registered on a personal repository has no runner
  group, so the approval is the only gate; an organization runner group
  limited to selected workflows on `main` would add a second one.
- The host is shared. The runner runs as the image's unprivileged `runner`
  user inside the container, with no host folder and no Docker socket mounted,
  so a job cannot reach other users' data or deploy credentials; `check` needs
  no secrets.
- Cache (`actions/cache`) is build acceleration only, never secret.

## Remove the runner

```bash
docker exec -e RUNNER_TOKEN=<removal-token> maru-ci-runner sh -c './config.sh remove --token "$RUNNER_TOKEN"'
docker rm -f maru-ci-runner
```

While no `maru-ci-linux` runner is online, `check` waits in the queue.
