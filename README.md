# Maru

> 마루 — the central floor of a hanok that every room opens onto.

**Maru is the on-prem control plane for CLI-like agent bots across your machines.**  
Coding-CLI UX. Your data stays home.

It is an open-source (MIT) workspace with its own server, **Maru Server**: desktop, web, and iOS clients talk to **your** server and workers.

## Wedge

| | |
| --- | --- |
| **On-premises** | Bots, memory, and tools run on infrastructure you control. No hosted-bot lock-in. |
| **AI Agent Bots** | Packages you *run* (standard Agent Skills / `SKILL.md` + Maru Bot templates), not only chat threads. |
| **CLI code-tool UX** | Intent → execute on a real machine → leave an artifact (briefing, patch, file, run log). Chat is the surface, not the finish line. |
| **Across your machines** | One control plane routes work (e.g. Mac app + home-server worker). Re-explaining context while hopping devices is a **failure signal**. |

Multi-device routing is a **differentiator**, not the category name. We lead with on-prem + CLI-like bots; orchestration is how that promise holds when you have more than one node.

Longer write-up: [docs/POSITIONING.md](docs/POSITIONING.md) · product plan: [docs/PRODUCT.md](docs/PRODUCT.md).

## Compared to nearby tools

| | Grok Bot | OpenMausBot | Hermes Agent | OpenClaw | Coding harnesses (e.g. OmO / Claude Code) | **Maru** |
| --- | --- | --- | --- | --- | --- | --- |
| In short | hosted assistant bot | open Grok-like chat app | strong open agent | open agent runtime | single-machine multi-agent coding | **on-prem bot control plane + workspace** |
| Source | closed | open (Apache-2.0) | open (MIT) | open (MIT) | open / product mix | open (MIT) |
| Agents run on | hosted service | local models + cloud computer per bot | your machine | your server | one dev machine (typical) | **your nodes** via Maru Server |
| Bot / skill packages | in-app | connected apps | skills, tools | plugins, skills | harness-specific | **Maru Bots + standard skills** |
| Multi-device job continuity | app-bound | chat-first | out of scope | runtime only | usually single host | **control plane goal** (MVP: app + home server) |
| Terminal / editor / live runs | no | chat-first | out of scope | out of scope | terminal-centric | built in (live runs, Claude Code attach) |

The closest open **chat** alternative is [OpenMausBot](https://github.com/milind-soni/OpenMausBot). Maru differs by staying **on-premises**, shipping a **workspace** (not chat-only), and treating **bots you run like a coding CLI** as the unit of work—with a path to **more than one machine**.

Maru is **not** “a coding-harness clone.” Coding CLIs stay excellent at repo work; Maru is where **personal bots, skills, approvals, and device workers** meet under one plane.

**Status:** pre-alpha. The repository is private and open to a few testers. Only the Beta line (`0.1.0-beta.N`, signed macOS arm64) is published; M1 (hosted-bot replacement dogfood) is in progress. Expect sharp edges.

## Screenshots

**Chat with a bot**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/chat-dark.png">
  <img alt="Chat with a bot" src="docs/assets/screenshots/chat-light.png" width="800">
</picture>

**Documents: a page editor with Save as Markdown**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/document-dark.png">
  <img alt="Documents: a page editor with Save as Markdown" src="docs/assets/screenshots/document-light.png" width="800">
</picture>

**Connect apps: Notion, Google, Figma, Cloudflare and more from one screen**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/connect-apps-dark.png">
  <img alt="Connect apps: Notion, Google, Figma, Cloudflare and more from one screen" src="docs/assets/screenshots/connect-apps-light.png" width="800">
</picture>

**Models: API keys and subscriptions**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/models-dark.png">
  <img alt="Models: API keys and subscriptions" src="docs/assets/screenshots/models-light.png" width="800">
</picture>

## Documents

- [Install guide](docs/install.md) and [install guide for agents](INSTALL_FOR_AGENTS.md) ([llms.txt](llms.txt))
- [Positioning](docs/POSITIONING.md) — wedge, failure signals, copy
- [Product definition](docs/PRODUCT.md) — what we build, why, and in what order
- [Future features](docs/FUTURE.md) — ideas outside the current milestones
- [Architecture decision records](docs/adr/)
- [Specs](docs/specs/) — written before code
- [Skills](skills/) — the skills every Maru Server ships with ([maru](skills/maru/SKILL.md), [maru-jobs](skills/maru-jobs/SKILL.md))
- [Optional plugins](plugins/) — plugins that are not in the built-in catalog, such as [maru-brief](plugins/maru-brief/skills/maru-brief/SKILL.md) for briefings and alerts and [maru-mail-send](plugins/maru-mail-send/skills/maru-mail-send/SKILL.md) for approval-gated Gmail send; install one with `maru plugin install --folder plugins/<name>`

## Install

Follow [docs/install.md](docs/install.md). An AI coding agent can do it for you: give it this repository's link and ask it to install Maru on your Mac. It follows [INSTALL_FOR_AGENTS.md](INSTALL_FOR_AGENTS.md).

During pre-alpha only the Beta line is published, and the repository is private, so install from a checkout:

```sh
MARU_CHANNEL=beta sh scripts/install.sh
```

The public `curl -fsSL https://maru.chaeyn.com/install.sh | sh` path and the stable feed [`desktop/0/latest/`](https://releases.maru.chaeyn.com/desktop/0/latest/) open with the first stable release. The landing page serves `scripts/install.sh`. The script detects OS/arch, downloads the matching asset from the public release host [`releases.maru.chaeyn.com`](https://releases.maru.chaeyn.com) (`desktop/0/latest/` by default; `MARU_CHANNEL=beta` / `nightly` select `desktop/0/beta/` and `desktop/0/nightly/`; legacy `dev` still selects the frozen `desktop/dev/`; `MARU_VERSION` selects `desktop/<tag>/`), verifies the SHA-256 checksum, and installs without sudo when the destination is writable. No GitHub token is required for install.

### Replacing an older build

Quit Maru. Download the macOS arm64 disk image from [`releases.maru.chaeyn.com/desktop/0/beta/`](https://releases.maru.chaeyn.com/desktop/0/beta/) and replace `Maru.app` in Applications. Do this for any install on 0.6.0 or older, and for a desktop already on 0.7.0-beta.x. Those builds do not move onto this line by themselves. The app id stays `com.chaeyn.maru`, so data, pairing, and saved secrets stay on this Mac. Beta and Nightly use `desktop/0/beta/` and `desktop/0/nightly/`.

Supported desktop release assets today: **macOS arm64** (DMG). On Linux, install Maru Server with `sh install.sh --server`. Overrides: `MARU_VERSION`, `MARU_CHANNEL`, `MARU_INSTALL_DIR`, `--dry-run`, and `--no-deps` (skip host tools such as `tmux`). After the app install, the script installs missing required host tools when it can; on macOS it uses Homebrew when present and otherwise prints the Homebrew install one-liner. See [docs/specs/0007-one-line-installer.md](docs/specs/0007-one-line-installer.md) and [docs/specs/0022-required-tools-setup.md](docs/specs/0022-required-tools-setup.md).

In the app, **Settings → Setup check** lists required and optional tools for this computer and each runs location, with Install or Copy command for anything missing.

On a new install the chat area shows **Get started**: connect Maru Server, connect a model account, and create your first bot from a starter template. The steps tick off by themselves and can be skipped ([spec 0032](docs/specs/0032-get-started-and-bot-templates.md)).

## Development

Requires Node.js 24 or later (see `.nvmrc` and `packageManager` in `package.json`).

```sh
npm ci
npm run check                          # same checks as CI (fail-fast)
npm test                               # full test suite (check uses test:changed)
npm run dev -w @chaeyn/maru-desktop    # start the desktop app with hot reload
```

On Linux, if Electron aborts with a `chrome-sandbox` error, make `node_modules/electron/dist/chrome-sandbox` owned by root with mode 4755.

Packaged builds (each run deletes `apps/desktop/out/` first so a stale compile cannot be packaged; the build commit stamp used by `--diag` and `main.log` is embedded at compile time):

```sh
npm run dist:mac:dev                  # Mac arm64: sign only, no notarization → release/Maru-mac-arm64.dmg (+ .sha256)
npm run dist:mac -w @chaeyn/maru-desktop     # Mac arm64: sign + notarize (release / tagged builds)
npm run dist -w @chaeyn/maru-desktop         # current platform (macOS arm64)
```

Artifacts write to `apps/desktop/release/`.

- **Local / install-script Mac builds** (`dist:mac:dev`): Developer ID **sign only**. Builds installed via `curl | sh` do not carry the quarantine flag, so Gatekeeper does not require notarization; signing still gives a stable Keychain identity for `safeStorage` and device pairing. A browser-downloaded unsigned or signed-but-not-notarized DMG is blocked by Gatekeeper until you clear quarantine or right-click → Open.
- **Release / tagged builds** (`dist:mac` and the `desktop-build` workflow): **sign + notarize**. The workflow fails if the Apple signing secrets are missing, so a public build is never unsigned.

## Run Maru on your Mac

Apple Silicon only for the packaged app today.

1. **Install a build.** Prefer the [Install](#install) steps. Or download the signed macOS arm64 Beta DMG from [`releases.maru.chaeyn.com/desktop/0/beta/`](https://releases.maru.chaeyn.com/desktop/0/beta/) or a [desktop-build](https://github.com/chaeyn/maru/actions/workflows/desktop-build.yml) Actions artifact. Open the DMG and drag Maru into Applications. Or run from source:

   ```sh
   npm ci
   npm run dev -w @chaeyn/maru-desktop
   ```

2. **Local packaging.** Prefer `npm run dist:mac:dev` on a Mac with a Developer ID certificate in the Keychain (sign only, no notarization). That matches the install-script path: no quarantine flag, so Gatekeeper does not demand notarization, while signing keeps a stable Keychain identity. If you download a non-notarized DMG in a browser, Gatekeeper blocks it; use right-click → Open → Open, or clear the quarantine flag:

   ```sh
   xattr -dr com.apple.quarantine /Applications/Maru.app
   ```

   A fully unsigned package (no Developer ID) needs the same Gatekeeper bypass.

3. **Install Maru Server.** Maru Server runs on the machine that is always on: a home server, or the same computer as the app.

   ```sh
   curl -fsSL https://maru.chaeyn.com/install.sh | sh -s -- --server
   ```

   It needs Node 24 or newer and npm, and on Linux a C++ compiler; the script does not install them. It builds the server from source into `~/.local/share/maru-server` and links `~/.local/bin/maru`. It downloads the source of the release from GitHub, which needs a public repository; until then, point the script at your checkout:

   ```sh
   MARU_SERVER_SOURCE=<checkout> sh scripts/install.sh --server
   ```

   Then start the server as a user service and check it:

   ```sh
   maru service install
   maru status
   ```

   `--service` on the installer runs `maru service install` for you. Details: [docs/specs/0007-one-line-installer.md](docs/specs/0007-one-line-installer.md).

4. **Pair the app.** On the server, print a one-time code:

   ```sh
   maru device pair <name>
   ```

   The code works once, for ten minutes. In the app, open **Settings → Connection** and enter the Server address and the Pairing code. The address is the URL the app can reach: `http://127.0.0.1:<port>` on the same machine, or a `wss://` address published with Cloudflare Tunnel + Access or Tailscale (spec 0027 §2.10). For Cloudflare Access the app sends a service token: the Client ID and Client Secret fields in Connection, or `MARU_CF_ACCESS_CLIENT_ID` and `MARU_CF_ACCESS_CLIENT_SECRET`.

   The server stores only the device's public key. Revoke a device with its id:

   ```sh
   maru device revoke <id>
   ```

5. **If Maru does not connect.** The main window, **Settings → Connection**, and the approvals card name the cause (for example "Can’t reach Maru Server." or "Cloudflare Access rejected the request.") with the next step. **Settings → Connection → Diagnostics** has **Copy diagnostics** and **Open logs folder**. The log is `~/Library/Application Support/Maru/logs/main.log` (`~/.config/Maru/logs/main.log` on Linux) and never holds tokens or Access secrets.

   From a terminal, `--diag` prints the build, the resolved connection without secrets, secure storage and device identity status, and the result of one real connect attempt, then exits:

   ```sh
   /Applications/Maru.app/Contents/MacOS/Maru --diag
   ```

   It reads the same environment variables and saved settings as the app. Exit code 0 means Maru Server answered. Compare the `build` commit with the commit you expect: two builds with the same version can differ.

**Coming from OpenClaw.** `maru import openclaw` imports bots, conversations, routines and media, with a dry run and a report. See [docs/specs/0027-phase4-import-checklist.md](docs/specs/0027-phase4-import-checklist.md).

## Work on this Mac and your home server

Maru lists terminals and agent runs from two kinds of location side by side: **This Mac** (the computer Maru runs on) and any number of ssh hosts, such as a home server. Each row carries a location badge. A run is one tmux window plus one folder under the runs folder (`started_at`, `meta.txt`, `prompt.txt`, `tty.log`, and `result.md` when the run is done).

1. **Make ssh work without a prompt** (for remote hosts). Maru runs ssh with `BatchMode=yes`, so it needs key-based login and a known host key. Add an alias to `~/.ssh/config` and connect once in a terminal to accept the key:

   ```text
   Host home-server
     HostName <server address>
     User <you>
   ```

   ```sh
   ssh home-server true
   ```

2. **Add the host.** Open **Settings → Workspaces** (or the command palette, "Workspaces settings"). This Mac is always there, with the tmux session `maru-runs` and the runs folder `~/.maru/runs`. Select **Add host** and enter the alias. A remote host defaults to the same tmux session and runs folder, where `~/` is that host's home. Pick the **Default location** for new terminals, then **Save**. `MARU_RUNS_HOST`, `MARU_RUNS_TMUX_SESSION`, and `MARU_RUNS_ROOT` set a default remote host until you save. Settings from an older Maru carry over.

3. **Open a terminal.** In the command palette, select **New terminal**, pick a location and a folder (recent folders are one click away), and select **Open**. The terminal is a window of a `maru-term` tmux session on that machine, so it survives quitting Maru. Install tmux from **Settings → Setup check** (or `brew install tmux` on a Mac with Homebrew). Without tmux, Maru opens a plain shell, says it ends when Maru quits, and links to Setup check.

4. **Watch a run.** Start agent work with **New Worker** from a Worker card or the command palette **Workers** action. Open a Worker's live terminal from its Worker pane, or open any run or terminal with **Open run in pane…** in the command palette. Maru starts **watching**: a read-only tmux client, so keys and paste never reach the run. Select **Take control** to type into it, and select it again to go back to watching. **Stop** sends Ctrl-C to the run's window after you confirm. The separate Runs list and **New run** button were removed on 2026-11-23 because Workers cover them.

Maru refreshes every 3 seconds while the Workers pane or a run pane is open. Each remote host costs one ssh command for runs and one for terminals over a shared connection (`ControlMaster`, socket under the app's user data folder). If a host fails, only that host's line says why, such as an unknown host key or a refused key. Maru reads tmux and the agent CLIs from your login shell's PATH, so Homebrew installs work even when Maru starts from the Dock.

**Agents acting on this Mac.** Settings → Devices also shows whether this Mac is paired to Maru Server as a device, which is what lets agents run commands here. Pairing itself happens in the Maru app and is stored by Maru Server.

**Run finished → bot session.** When a run ends on this computer or a remote host, Maru Server posts **one** message to the owning bot’s conversation (`owner_session` in that run’s `meta.txt`). The message names the run id, location, outcome (succeeded / failed / stopped / interrupted), the `result.md` path, and an optional first-line summary. It does not include the prompt, `tty.log`, tokens, or other secrets. Desktop marks `.reported` after a successful send and reuses a stable `idempotencyKey`, so a restart does not deliver duplicates. Local runs use the runs-folder watch; remote hosts are scanned on a short interval because ssh has no filesystem events. Details: [spec 0005](docs/specs/0005-background-runs.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
