# Maru

> 마루 — the central floor of a hanok that every room opens onto.

**Maru is an open-source, on-premises AI Workspace.** It brings what you do today in assistant bots like Grok Bot, coding-agent runs like Claude Code, and a terminal/editor/panes workspace into **one desktop app running against your own server**.

- **Many agents at once, still clean.** Run several AI agents side by side and see every run live — with the simplicity of a hosted assistant bot and no setup.
- **Open.** MIT licensed, self-hosted, no lock-in. Your data stays on your server.
- **Developer-friendly.** CLI, SDK, plugins and skills; readable config files; everything scriptable.
- **Strong agents out of the box.** The target is agent performance on par with [Hermes Agent](https://github.com/NousResearch/hermes-agent): install it and it works.
- **Built on [OpenClaw](https://github.com/openclaw/openclaw)**, consumed as an upstream dependency, not a fork.

| | Grok Bot | OpenMausBot | Hermes Agent | OpenClaw | **Maru** |
| --- | --- | --- | --- | --- | --- |
| In short | simple assistant bot | open-source Grok Bot alternative (chat app) | strong open agent | open agent runtime | **simple + open + on-prem + workspace** |
| Source | closed | open (Apache-2.0) | open (MIT) | open (MIT) | open (MIT) |
| Agents run on | hosted service | local Claude/Codex + a cloud computer per bot | your machine | your server | your server's OpenClaw Gateway, no cloud computers required |
| Terminal / editor / panes | no | chat-first | out of scope | out of scope | built in, plus Claude Code runs |
| Extend with | in-app features | connected apps | skills, tools | plugins, skills | skills, plugins, CLI, SDK, readable config |

The closest open-source project is [OpenMausBot](https://github.com/milind-soni/OpenMausBot). Maru differs in three ways: it is **on-premises** (agents run on your own server through the OpenClaw Gateway), it is a **workspace** (terminal, editor, panes and Claude Code runs, not only chat), and it is **developer-first** (skills, plugins, CLI).

Maru runs on **desktop (Electron), web, and iOS (SwiftUI)**. The home server is the source of truth; every client is a thin, offline-capable view of it.

> 한국어: Maru는 오픈소스 온프레미스 AI 워크스페이스예요. 비서 봇·코딩 에이전트·터미널 작업 공간을 내 서버 위의 앱 하나로 모아요. 자세한 내용은 [제품 정의서](docs/PRODUCT.md)를 보세요.

**Status:** pre-alpha, planning (M0). Not usable yet.

## Documents

- [Product definition](docs/PRODUCT.md) — what we build, why, and in what order
- [Future features](docs/FUTURE.md) — ideas outside the current milestones
- [Architecture decision records](docs/adr/)
- [Specs](docs/specs/) — written before code

## Install

One-liner (macOS arm64 or Linux x86_64):

```sh
curl -fsSL https://maru.chaeyn.com/install.sh | sh
```

Optional env: `MARU_VERSION` (default `latest`), `MARU_BASE_URL` (default `https://maru.chaeyn.com`).

**Manual macOS:** download `Maru-mac-arm64.dmg` from [Releases](https://github.com/chaeyn/maru/releases) or [desktop-build](https://github.com/chaeyn/maru/actions/workflows/desktop-build.yml) artifacts, open it, and drag Maru into Applications.

## Development

Requires Node.js 24 or later.

```sh
npm ci
npm run typecheck && npm run lint && npm test && npm run build
npm run dev -w @chaeyn/maru-desktop    # start the desktop app with hot reload
```

On Linux, if Electron aborts with a `chrome-sandbox` error, make `node_modules/electron/dist/chrome-sandbox` owned by root with mode 4755.

Packaged builds:

```sh
npm run dist -w @chaeyn/maru-desktop         # current platform
npm run dist:mac -w @chaeyn/maru-desktop     # macOS arm64 dmg + zip
npm run dist:linux -w @chaeyn/maru-desktop   # Linux x64 AppImage
```

Artifacts write to `apps/desktop/release/`. CI produces a Developer ID–signed and notarized macOS DMG when Apple signing secrets are configured; otherwise the workflow builds unsigned so forks stay green.

## Run Maru on your Mac

Apple Silicon only for the packaged app today.

1. **Install a build.** Download the signed and notarized macOS arm64 DMG (or ZIP) from [Releases](https://github.com/chaeyn/maru/releases) or from a [desktop-build](https://github.com/chaeyn/maru/actions/workflows/desktop-build.yml) Actions artifact. Open the DMG and drag Maru into Applications. Or run from source:

   ```sh
   npm ci
   npm run dev -w @chaeyn/maru-desktop
   ```

2. **Local unsigned builds only.** A DMG you package yourself without a Developer ID certificate is not notarized. Gatekeeper may block it on first launch: right-click the app → Open → Open, or clear the quarantine flag:

   ```sh
   xattr -dr com.apple.quarantine /Applications/Maru.app
   ```

3. **Connect to your Gateway.** Open **Settings → Connection** from the account menu, the command palette (Ctrl+K or ⌘K, "Gateway connection"), or the **Open Connection settings** button that the main window shows while no Gateway is connected.

   - **Gateway URL:** the WebSocket address, such as `ws://127.0.0.1:18789`.
   - **Token:** the `gateway.auth.token` value from `~/.openclaw/openclaw.json` on the Gateway host. Never commit it.
   - Select **Test connection** to check the settings, then **Save**. The assistant and approvals reconnect right away. You do not need to restart the app.

   Maru keeps the token encrypted with the OS keychain through Electron `safeStorage`, and the window never sees it. **Replace** and **Clear** change it. Saved settings win over the `MARU_GATEWAY_URL` and `OPENCLAW_GATEWAY_TOKEN` environment variables. With nothing saved, Maru uses the local OpenClaw token only for a loopback URL.

   **Gateway on another machine.** The Gateway listens on loopback only. One option is an SSH tunnel, after which the URL above works unchanged:

   ```sh
   ssh -N -L 18789:127.0.0.1:18789 <home-server>
   ```

   Use the server's token, not the one in your local `~/.openclaw/openclaw.json`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
