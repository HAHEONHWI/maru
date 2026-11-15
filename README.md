# Maru

> 마루 — the central floor of a hanok that every room opens onto.

Maru is a personal AI workspace: notes and knowledge, calendar, an AI assistant, and dev tools in one place, on **desktop (Electron), web, and iOS (SwiftUI)**. The home server is the source of truth; every client is a thin, offline-capable view of it. The assistant is powered by [OpenClaw](https://github.com/openclaw/openclaw), consumed as an upstream dependency rather than a fork.

**Status:** pre-alpha, planning (M0). Not usable yet.

## Documents

- [Product definition](docs/PRODUCT.md) — what we build, why, and in what order
- [Future features](docs/FUTURE.md) — ideas outside the current milestones
- [Architecture decision records](docs/adr/)
- [Specs](docs/specs/) — written before code

## Development

Requires Node.js 24 or later.

```sh
npm ci
npm run typecheck && npm run lint && npm test && npm run build
npm run dev -w @maru/desktop    # start the desktop app with hot reload
```

On Linux, if Electron aborts with a `chrome-sandbox` error, make `node_modules/electron/dist/chrome-sandbox` owned by root with mode 4755.

Packaged builds:

```sh
npm run dist -w @maru/desktop         # current platform
npm run dist:mac -w @maru/desktop     # macOS arm64 dmg + zip
npm run dist:linux -w @maru/desktop   # Linux x64 AppImage
```

Artifacts write to `apps/desktop/release/`. CI produces a Developer ID–signed and notarized macOS DMG when Apple signing secrets are configured; otherwise the workflow builds unsigned so forks stay green.

## Run Maru on your Mac

Apple Silicon only for the packaged app today.

1. **Install a build.** Download the signed and notarized macOS arm64 DMG (or ZIP) from [Releases](https://github.com/chaeyn/maru/releases) or from a [desktop-build](https://github.com/chaeyn/maru/actions/workflows/desktop-build.yml) Actions artifact. Open the DMG and drag Maru into Applications. Or run from source:

   ```sh
   npm ci
   npm run dev -w @maru/desktop
   ```

2. **Local unsigned builds only.** A DMG you package yourself without a Developer ID certificate is not notarized. Gatekeeper may block it on first launch: right-click the app → Open → Open, or clear the quarantine flag:

   ```sh
   xattr -dr com.apple.quarantine /Applications/Maru.app
   ```

3. **Reach the home-server Gateway.** The Gateway listens on loopback only. Forward it over SSH, then point Maru at the tunnel:

   ```sh
   ssh -N -L 18789:127.0.0.1:18789 <home-server>
   ```

   Read the token from the server’s `~/.openclaw/openclaw.json` (`gateway.auth.token`). Never commit it.

4. **Pass env into a GUI-launched app.** Finder/Dock launches do not inherit your shell environment. Maru’s main process reads `process.env.MARU_GATEWAY_URL` and `process.env.OPENCLAW_GATEWAY_TOKEN` (see `apps/desktop/src/main/approvals/connect.ts`). macOS `open(1)` documents `--env NAME=VALUE` as adding that variable to the launched application’s environment, so use:

   ```sh
   open -n -a Maru \
     --env MARU_GATEWAY_URL=ws://127.0.0.1:18789 \
     --env OPENCLAW_GATEWAY_TOKEN=<token>
   ```

   `launchctl setenv` can set a user-domain default for some launch paths, but it is easy to miss for apps already open or launched via Launch Services; prefer `open --env` for a single test session.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
