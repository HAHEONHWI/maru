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
npm run dev -w apps/desktop    # start the desktop app with hot reload
```

On Linux, if Electron aborts with a `chrome-sandbox` error, make `node_modules/electron/dist/chrome-sandbox` owned by root with mode 4755.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
