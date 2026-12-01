# Self-hosted macOS runner for desktop CI

> This is an operations note for the maintainer. Contributors do not need a runner or signing certificates.

Maru’s desktop mac jobs (`desktop-build`, `desktop-beta-build`) run only on a repo-registered self-hosted Apple Silicon
runner. There is no GitHub-hosted macOS fallback. If the Mac is offline or busy,
the job waits in the queue.

The CI `check` job no longer runs on the Mac; it runs on a self-hosted Linux
runner on pushes to `main` only. See
[self-hosted-linux-runner.md](self-hosted-linux-runner.md).

## Labels

Register the runner with at least:

| Label | Purpose |
| --- | --- |
| `self-hosted` | Default Actions label |
| `macOS` | OS |
| `ARM64` | Arch (Apple Silicon) |
| `maru-mac` | Maru-specific selector for desktop builds |
| `maru-ci` | Selector for the short version job of the Beta build |

Every desktop mac job uses `runs-on: [self-hosted, macOS, ARM64, maru-mac]`.
One runner with both `maru-mac` and `maru-ci` is enough; the version job and
the build then run one after the other.

## Keep the Mac's name out of the logs

Every job log starts with `Runner name` and `Machine name`. The runner name is
what you type at registration, so pick a generic one (`maru-mac-1`). The machine
name is the Mac's own host name, which often carries a person's name, and the
runner has no setting for it.

The runner's worker process can be given a generic name instead, without
changing the Mac's settings. Build a small library that answers `gethostname`
and `uname` with a fixed name:

```c
#include <string.h>
#include <sys/utsname.h>
#include <unistd.h>

#define GENERIC_NAME "maru-mac"

static int generic_gethostname(char *name, size_t len) {
  if (name == NULL || len == 0) return -1;
  strlcpy(name, GENERIC_NAME, len);
  return 0;
}

static int generic_uname(struct utsname *info) {
  int result = uname(info);
  if (result == 0) strlcpy(info->nodename, GENERIC_NAME, sizeof(info->nodename));
  return result;
}

__attribute__((used)) static const struct {
  const void *replacement;
  const void *replacee;
} interposers[] __attribute__((section("__DATA,__interpose"))) = {
  {(const void *)generic_gethostname, (const void *)gethostname},
  {(const void *)generic_uname, (const void *)uname},
};
```

```bash
clang -dynamiclib -O2 -arch arm64 -arch x86_64 -o hostname.dylib hostname.c
codesign -s - -f hostname.dylib
```

After `config.sh`, add one line to the `.env` file in the runner's folder, then
install the service:

```text
DYLD_INSERT_LIBRARIES=/absolute/path/to/hostname.dylib
```

The runner's listener reads `.env` when it starts and hands the variable to the
worker it starts for each job, which is the process that writes `Machine name`.
System programs and the runner's own Node ignore the variable, so job steps run
as before. The listener itself still knows the real name and uses it only in
its session with GitHub, which no log shows.

Check it once: run any job on the runner and read the top of its log. The
account name in paths such as `/Users/<name>/…` still shows in build logs.

## Register the runner (launchd)

On the Mac that will build:

1. Install **Xcode Command Line Tools** (`xcode-select --install`) so
   `codesign`, `spctl`, and `xcrun stapler` work. A full Xcode.app is fine too.
2. Install **Node.js 24** (the version `setup-npm` expects). Do not rely on
   global `npm install -g` for CI; workflows use the repo’s
   `.github/actions/setup-npm` composite (Node 24 + `npm ci`). On self-hosted
   runners it skips the Actions caches for npm and `node_modules` and installs
   from the runner's own `~/.npm`.
3. In the GitHub repo: **Settings → Actions → Runners → New self-hosted runner**,
   choose macOS ARM64, and follow the download / config commands GitHub shows.
4. When `config.sh` asks for a name, give a generic one such as `maru-mac-1`,
   not the Mac's own name. When it asks for labels, include `maru-mac` and
   `maru-ci` (plus the defaults).
5. Install the runner as a **launchd** service so it survives logout:

   ```bash
   # From the actions-runner directory GitHub told you to create:
   ./svc.sh install
   ./svc.sh start
   ./svc.sh status
   ```

   `svc.sh` writes a LaunchAgent/LaunchDaemon plist and loads it. Prefer a
   dedicated OS user that can unlock signing material only for the duration of
   a job (see Security below).

6. Confirm the runner shows **Idle** in the repo’s Runners page and that its
   labels include `maru-mac`.

Keep the working directory GitHub Actions uses free of leftover build trees;
the workflows delete `apps/desktop/out` and `apps/desktop/release` at the start
of each mac job.

## `MAC_RUNNER_STATUS_TOKEN`

No workflow uses this secret any more: the `mac-online` probe that skipped
`check` while no Mac was online was removed when `check` moved to the Linux
runner, and the desktop builds are manual and simply wait for the Mac. The
secret can be deleted (Settings → Secrets and variables → Actions). If a future
Mac-only job wants the same skip-when-offline probe, it needs a fine-grained
token for this repository with **Administration → Read**.

## Security

Self-hosted runners are a persistent trust boundary.

- **Only trusted workflows on push / tag / `workflow_dispatch` / release.**
  Do **not** add `pull_request` (or `pull_request_target`) triggers that schedule
  work on the self-hosted Mac. Fork PRs can execute arbitrary code on the
  machine.
- Signing: workflows write the App Store Connect `.p8` under `RUNNER_TEMP`, set
  `APP_BUILDER_TMP_DIR` so electron-builder’s temporary keychain lives there
  (not the login keychain), and delete key / keychain material in an `always()`
  step while restoring the previous keychain search list.
- Do not put long-lived Developer ID certs into the login keychain for CI; let
  `CSC_LINK` / electron-builder import into the temp keychain for the job. A
  developer machine used as the runner often still has the same identity in
  login — that is expected; CI must not rely on removing login from the
  keychain search list.
- Cache: `actions/cache` works on self-hosted runners for this repo; keep it.
  Treat the cache as non-secret build acceleration only.
- Concurrency group `maru-mac-runner` allows only one mac desktop build at a
  time so two workflows do not share the machine’s workspace.

## Signing by certificate hash (ambiguous Developer ID)

On a self-hosted Mac, electron-builder imports `CSC_LINK` into a temp keychain
and prepends that keychain to the user search list. The login keychain often
already has the same `Developer ID Application: …` common name. electron-builder
26 resolves the identity’s SHA-1 (`identityHash` in the log) but
`MacPackager.doSign` then calls `@electron/osx-sign` with `identity.name`, so
`codesign` receives `--sign "Developer ID Application: …"` and fails with
`ambiguous (matches … in <temp>.keychain and … in login.keychain-db)`.

Maru’s fix:

1. `scripts/ci-mac-signing-prepare.sh` materializes `CSC_LINK`, runs
   `scripts/ci-mac-signing-cert-hash.sh` (openssl PKCS#12 → leaf SHA-1), exports
   `CSC_NAME=<40-char hex>`, and prints
   `mac signing identity hash (CSC_NAME dry-run): …` (hash only, no secrets).
2. `apps/desktop/electron-builder.yml` sets `mac.sign` to
   `scripts/sign-mac-with-hash.cjs`, which calls electron-builder’s mac sign
   helper with that SHA-1 (preferring `CSC_NAME`) so `@electron/osx-sign` runs
   `codesign --sign <hash> --keychain <temp>`.
3. Cleanup still restores the pre-job keychain search list; the job never
   removes the login keychain from the search list to work around ambiguity.

`@electron/osx-sign` already prefers `identity.hash` when present; the custom
hook exists because electron-builder 26 overwrites the prepared hash with the
common name before invoking it.

## Remove the runner

On the Mac:

```bash
# From the actions-runner directory:
./svc.sh stop
./svc.sh uninstall
./config.sh remove --token <removal-token-from-github-ui>
```

In GitHub: **Settings → Actions → Runners**, remove the runner if it still
appears. Desktop builds then wait in the queue until a runner with `maru-mac`
is registered again.

## Every mac job runs only on the Mac

GitHub-hosted minutes are limited, so every mac job runs on self-hosted Mac
runners:

| Workflow | Runner | Fallback |
| --- | --- | --- |
| `ci.yml` (`check`: same-repo pull requests while private, `main` pushes, tags, manual) | Linux: `[self-hosted, Linux, X64, maru-ci-linux]` ([Linux runner](self-hosted-linux-runner.md)) | waits in the queue |
| `release-please.yml` (manual, and `main` pushes that change `.release-please-manifest.json`) | Linux: `[self-hosted, Linux, X64, maru-ci-linux]` | waits in the queue |
| Version job of `desktop-beta-build.yml` | `[self-hosted, macOS, maru-ci]` | none |
| `desktop-beta-build.yml` (mac, manual only) | `[self-hosted, macOS, ARM64, maru-mac]` | none |
| `desktop-build.yml` (mac, release published or manual) | `[self-hosted, macOS, ARM64, maru-mac]` | none |

Desktop release jobs are macOS only. They do not use a GitHub-hosted runner.

One runner with the labels `maru-mac,maru-ci` runs every mac job, one at a
time. A second instance with `maru-ci` only lets a build's version job start
while another build is running. Custom labels are declared in
`.github/actionlint.yaml`.

Each desktop build job ends with an `always()` step that unregisters every
`.app` bundle under `apps/desktop/release` and `apps/desktop/dist` from
LaunchServices (`lsregister -u`) and deletes it. A built copy left in the
runner's work folder would otherwise claim the `maru://` URL scheme from the
installed app.

No `pull_request` workflow runs on a self-hosted Mac runner. On the Linux
runner, `ci.yml` takes pull requests only from branches of this repository and
only while the repository is private; once public, pull requests run `pr.yml`
on a GitHub-hosted runner. `scripts/workflow-runners.test.mjs`
fails when a self-hosted workflow gains an untrusted trigger. Keep it that way.
