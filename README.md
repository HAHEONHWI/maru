# Maru

> 마루 — the central floor of a hanok that every room opens onto.

[한국어](README.ko.md)

**Maru runs your AI bots on your own computers.** A bot lives on Maru Server, a server you install at home or on your Mac. You talk to it in the Maru desktop app. It does real work on your machines and hands back files, documents, and pages.

Maru is open source (MIT). There is no hosted part: your bots, conversations, and keys stay on your server.

**Status: pre-alpha.** Expect sharp edges. Feedback goes to the Maru Discord: DISCORD_INVITE_URL

## What Maru does today

- **Bots on your own server.** Maru Server keeps the bots, conversations, memory, and secrets, and keeps working while the app is closed. Each bot has its own model, instructions, and folder. Start one from a template (`maru bot templates`).
- **A desktop app.** Chat with your bots, approve what they want to do, and watch their work live. Everything the app does is also a `maru` command.
- **Work on other machines.** Add computers you reach with ssh (`maru device add`) or join another computer to your server (`maru serve --join`). A bot hands coding work to Workers, such as Claude Code or Codex, on the computer you pick, and you can watch a Worker's terminal or take control of it.
- **Artifacts and documents.** A bot hands over files and small interactive pages, which open beside the conversation. You write Markdown documents in the same pane, link them, and keep collections.
- **Connect apps.** Connect services such as Gmail, Google Calendar, and Google Drive once, and every bot can use them. Plugins add connectors and the skills that explain them.
- **Computer use.** A bot can operate apps on your Mac, or a full Linux desktop in a Docker container, while you watch and take over at any time.
- **Usage.** **Settings → Usage** shows how much of each model account's allowance is used and when it resets.
- **Discord presence.** Optionally show "using Maru" on your Discord profile. It never shows a bot name, a title, or message text. Off until you turn it on in **Settings → General**.
- **Routines and approvals.** Bots can run on a schedule. Actions that reach the outside world wait for your approval and are kept in an audit log.

## Screenshots

To be added:

- Get started: choosing where Maru lives
- A conversation with a bot and an artifact open beside it
- A Worker's live terminal
- Connect apps
- Settings → Usage
- Computer use: watching a bot operate a desktop

## Requirements

| Part | Runs on |
| --- | --- |
| Desktop app | macOS on Apple Silicon (arm64) |
| Maru Server | macOS or Linux, Node 24 or newer with npm, tmux 3.2 or newer. On Linux also `make`, `python3`, and a C++ compiler |

The server can run on the same Mac as the app, or on another computer you reach with ssh.

## Install

Follow [docs/install.md](docs/install.md). An AI coding agent can do it for you: give it this repository's link and ask it to install Maru. It follows [INSTALL_FOR_AGENTS.md](INSTALL_FOR_AGENTS.md).

## Documents

- [Install guide](docs/install.md) and [install guide for agents](INSTALL_FOR_AGENTS.md)
- [Product definition](docs/PRODUCT.md) and [positioning](docs/POSITIONING.md)
- [Specs](docs/specs/), written before code, and [architecture decision records](docs/adr/)
- [Maru Server](docs/specs/0027-maru-server.md): the server, its commands, devices, and remote access
- [Skills](skills/) every Maru Server ships with, and [optional plugins](plugins/) (`maru plugin install --folder plugins/<name>`)
- [Design system](DESIGN.md)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
