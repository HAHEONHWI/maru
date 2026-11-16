# Maru

> 마루 — the central floor of a hanok that every room opens onto.

**Maru is the on-prem control plane for CLI-like agent bots across your machines.**  
Coding-CLI UX. Your data stays home.

It is an open-source (MIT) workspace built on [OpenClaw](https://github.com/openclaw/openclaw) as an **upstream dependency** (not a fork): desktop, web, and iOS clients talk to **your** gateway and workers.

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
| Agents run on | hosted service | local models + cloud computer per bot | your machine | your server | one dev machine (typical) | **your nodes** via OpenClaw Gateway |
| Bot / skill packages | in-app | connected apps | skills, tools | plugins, skills | harness-specific | **Maru Bots + standard skills** |
| Multi-device job continuity | app-bound | chat-first | out of scope | runtime only | usually single host | **control plane goal** (MVP: app + home server) |
| Terminal / editor / live runs | no | chat-first | out of scope | out of scope | terminal-centric | built in (live runs, Claude Code attach) |

The closest open **chat** alternative is [OpenMausBot](https://github.com/milind-soni/OpenMausBot). Maru differs by staying **on-premises**, shipping a **workspace** (not chat-only), and treating **bots you run like a coding CLI** as the unit of work—with a path to **more than one machine**.

Maru is **not** “a coding-harness clone.” Coding CLIs stay excellent at repo work; Maru is where **personal bots, skills, approvals, and device workers** meet under one plane.

> 한국어: Maru는 **내 기기들 위에서 CLI처럼 돌아가는 에이전트 봇**을 묶는 온프레미스 컨트롤 플레인이에요. 데이터는 홈 서버에 두고, 앱은 그 위를 비추는 화면이에요. 포지션 요약은 [POSITIONING.md](docs/POSITIONING.md), 제품 순서는 [PRODUCT.md](docs/PRODUCT.md)를 보세요.

**Status:** pre-alpha. Signed macOS arm64 builds and a one-line installer path exist; M1 (hosted-bot replacement dogfood) is in progress. Expect sharp edges.

## Documents

- [Positioning](docs/POSITIONING.md) — wedge, failure signals, copy
- [Product definition](docs/PRODUCT.md) — what we build, why, and in what order
- [Future features](docs/FUTURE.md) — ideas outside the current milestones
- [Architecture decision records](docs/adr/)
- [Specs](docs/specs/) — written before code
- [Skills](skills/) — OpenClaw agent skills shipped with Maru, e.g. [maru-brief](skills/maru-brief/SKILL.md) for briefings and alerts

## Install

```sh
curl -fsSL https://maru.chaeyn.com/install.sh | sh
```

The landing page serves `scripts/install.sh`. The script detects OS/arch, downloads the matching GitHub Release asset from [chaeyn/maru](https://github.com/chaeyn/maru/releases), verifies a SHA-256 checksum when the release publishes one, and installs without sudo when the destination is writable.

Supported release assets today: **macOS arm64** (DMG) and **Linux x86_64** (AppImage). Overrides: `MARU_VERSION`, `MARU_INSTALL_DIR`, and `--dry-run`. See [docs/specs/0007-one-line-installer.md](docs/specs/0007-one-line-installer.md).

## Development

Requires Node.js 24 or later.

```sh
npm ci
npm run typecheck && npm run lint && npm test && npm run build
npm run dev -w @chaeyn/maru-desktop    # start the desktop app with hot reload
```

On Linux, if Electron aborts with a `chrome-sandbox` error, make `node_modules/electron/dist/chrome-sandbox` owned by root with mode 4755.

Packaged builds (each run deletes `apps/desktop/out/` first so a stale compile cannot be packaged; the build commit stamp used by `--diag` and `main.log` is embedded at compile time):

```sh
npm run dist:mac:dev                  # Mac arm64: sign only, no notarization → release/Maru-mac-arm64.dmg (+ .sha256)
npm run dist:mac -w @chaeyn/maru-desktop     # Mac arm64: sign + notarize (release / tagged builds)
npm run dist:linux -w @chaeyn/maru-desktop   # Linux x64 AppImage
npm run dist -w @chaeyn/maru-desktop         # current platform
```

Artifacts write to `apps/desktop/release/`.

- **Local / install-script Mac builds** (`dist:mac:dev`): Developer ID **sign only**. Builds installed via `curl | sh` do not carry the quarantine flag, so Gatekeeper does not require notarization; signing still gives a stable Keychain identity for `safeStorage` and device pairing. A browser-downloaded unsigned or signed-but-not-notarized DMG is blocked by Gatekeeper until you clear quarantine or right-click → Open.
- **Release / tagged builds** (`dist:mac` and the `desktop-build` workflow): **sign + notarize** when Apple signing secrets are present; otherwise the workflow builds unsigned so forks stay green.

## Run Maru on your Mac

Apple Silicon only for the packaged app today.

1. **Install a build.** Prefer the [Install](#install) one-liner. Or download the signed and notarized macOS arm64 DMG (or ZIP) from [Releases](https://github.com/chaeyn/maru/releases) or a [desktop-build](https://github.com/chaeyn/maru/actions/workflows/desktop-build.yml) Actions artifact. Open the DMG and drag Maru into Applications. Or run from source:

   ```sh
   npm ci
   npm run dev -w @chaeyn/maru-desktop
   ```

2. **Local packaging.** Prefer `npm run dist:mac:dev` on a Mac with a Developer ID certificate in the Keychain (sign only, no notarization). That matches the install-script path: no quarantine flag, so Gatekeeper does not demand notarization, while signing keeps a stable Keychain identity. If you download a non-notarized DMG in a browser, Gatekeeper blocks it; use right-click → Open → Open, or clear the quarantine flag:

   ```sh
   xattr -dr com.apple.quarantine /Applications/Maru.app
   ```

   A fully unsigned package (no Developer ID) needs the same Gatekeeper bypass.

3. **Connect to your Gateway.** Open **Settings → Connection** from the account menu, the command palette (Ctrl+K or ⌘K, "Gateway connection"), or the **Open Connection settings** button that the main window shows while no Gateway is connected.

   - **Gateway URL:** the WebSocket address, such as `ws://127.0.0.1:18789` or `wss://gateway.example.com`.
   - **Token:** the `gateway.auth.token` value from `~/.openclaw/openclaw.json` on the Gateway host. Never commit it.
   - **Cloudflare Access (optional):** Client ID and Client Secret for a Gateway published behind Cloudflare Tunnel + Access. Maru sends `CF-Access-Client-Id` and `CF-Access-Client-Secret` on `wss://` non-loopback upgrades only.
   - Select **Test connection** to check the settings, then **Save**. Test distinguishes Access rejected, Gateway auth failed, unreachable, and ok. The assistant and approvals reconnect right away. You do not need to restart the app.

   Maru keeps the token and Access pair encrypted with the OS keychain through Electron `safeStorage`, and the window never sees them. **Replace** and **Clear** change each field. Saved settings win over environment variables. With nothing saved, Maru uses the local OpenClaw token only for a loopback URL.

   **Remote Gateway (recommended).** Publish the Gateway as `wss://` behind Cloudflare Tunnel + Access (PRODUCT.md §5.1). In Connection, set the `wss://` URL, the Gateway token, and the Access service token pair.

   **Remote Gateway: approve Maru once.** A remote Gateway does not trust a new device until its owner approves it. The first time Maru connects, the main window and **Settings → Connection** show "Waiting for approval on your Gateway", a short device code, and the command to run on the Gateway host:

   ```sh
   openclaw devices list
   openclaw devices approve <request id>
   ```

   Check that the request shows the "Maru (desktop)" device and the operator scopes `operator.read`, `operator.write`, `operator.approvals`, and `operator.admin`. Maru keeps retrying and connects within about 30 seconds of approval, with no restart. The Gateway then issues a device token, which Maru stores encrypted like the other secrets. Each Maru install has its own device. If you remove the device on the Gateway, Maru asks again. A loopback connection, including an SSH tunnel, is approved silently.

   **Alternative: SSH tunnel.** The Gateway listens on loopback only. You can still forward it and use a loopback URL:

   ```sh
   ssh -N -L 18789:127.0.0.1:18789 <home-server>
   ```

   Use the server's token, not the one in your local `~/.openclaw/openclaw.json`.

4. **Optional env fallback.** With nothing saved in Settings, you can still pass connection values into a GUI launch (saved settings win when present):

   ```sh
   open -n -a Maru \
     --env MARU_GATEWAY_URL=wss://gateway.example.com \
     --env OPENCLAW_GATEWAY_TOKEN=<token> \
     --env MARU_CF_ACCESS_CLIENT_ID=<access-client-id> \
     --env MARU_CF_ACCESS_CLIENT_SECRET=<access-client-secret>
   ```

5. **If Maru does not connect.** The main window, **Settings → Connection**, and the approvals card name the cause (for example "Can’t find the Gateway host." or "Cloudflare Access rejected the request.") with the next step. **Settings → Connection → Diagnostics** has **Copy diagnostics** and **Open logs folder**. The log is `~/Library/Application Support/Maru/logs/main.log` (`~/.config/Maru/logs/main.log` on Linux) and never holds tokens or Access secrets.

   From a terminal, `--diag` prints the build, the resolved connection without secrets, secure storage and device identity status, and the result of one real connect attempt, then exits:

   ```sh
   /Applications/Maru.app/Contents/MacOS/Maru --diag
   ```

   It reads the same environment variables and saved settings as the app. Exit code 0 means the Gateway answered (connected or waiting for approval). Compare the `build` commit with the commit you expect: two builds with the same version can differ.

## See your agents' runs from the Mac

Claude Code and Cursor runs often live on a home server: one tmux window per run in a session such as `maru`, and one folder per run under `~/dev/maru-runs/<key>/` (`started_at`, `meta.txt`, `prompt.txt`, `tty.log`, and `result.md` when the run is done). Maru on the Mac reads them over ssh.

1. **Make ssh work without a prompt.** Maru runs ssh with `BatchMode=yes`, so it needs key-based login and a known host key. Add an alias to `~/.ssh/config` and connect once in a terminal to accept the key:

   ```text
   Host home-server
     HostName <server address>
     User <you>
   ```

   ```sh
   ssh home-server true
   ```

2. **Point Maru at the server.** Open **Settings → Runs** (or the command palette, "Runs settings"), choose **Over ssh**, and enter the alias. The tmux session defaults to `maru` and the runs folder to `~/dev/maru-runs`, where `~/` is the server's home. **Save** switches right away. You can also set the defaults with `MARU_RUNS_HOST`, `MARU_RUNS_TMUX_SESSION`, and `MARU_RUNS_ROOT`; saved settings win over them.

3. **Watch a run.** The Activity tab lists background runs with an engine badge (Claude Code or Cursor), the elapsed time, and the last line on screen. Select one to open its terminal in the Runs tab. Maru starts **watching**: a read-only tmux client, so keys and paste never reach the run. Select **Take control** to type into it, and select it again to go back to watching. **Stop** sends Ctrl-C to the run's window after you confirm.

Maru refreshes every 3 seconds while the Activity or Runs tab is open. Each refresh is one ssh command over a shared connection (`ControlMaster`, socket under the app's user data folder). If ssh fails, the runs list says why, such as an unknown host key or a refused key.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
