# 0056 Install a missing engine CLI and continue sign-in

Status: accepted

## Goal

A new user who signs in to a Claude subscription, Codex, or another engine on a device without its CLI gets a next step, not a dead end. Maru offers to install the CLI and then continues the sign-in with no second click.

## User stories

- I press Sign in on the Models page and the CLI is missing. The row says "Claude Code isn't installed on This Mac." and offers Install and Copy command.
- I press Install. The row shows "Installing, then signing in", then the usual sign-in step.
- The install fails. The row says why in one sentence and links the vendor install page.
- I want the checked folders. A Details disclosure lists them with the home folder as `~`.

## Design

- Catalog: `apps/server/src/engines/install.ts` holds the install command and the vendor page per engine. The desktop shows the same command from `ENGINE_CLI_INSTALL` in `apps/desktop/src/shared/subscriptions.ts` before it runs. Both tables are changed together. Grok Build and Antigravity have no command Maru can run and send the user to the vendor page.
- Server: sign-in refuses a missing CLI with the one-line sentence `<CLI> isn't installed on this device.` and a second line `Checked: …` with the home folder as `~`. The method `agent.install` (`maru agent install <name>`) runs the catalog command on the device the server runs on, then looks for the engine again and refreshes the agent list. It answers `ok`, or `failed` with a sentence and the vendor URL. It never runs a command the catalog does not list, and it does nothing when the CLI is already there.
- Desktop: the sign-in phase `not-installed` carries the details, the command, and an optional failure. The phase `installing` covers the run. Pressing Install calls sign-in with intent `install`, which calls `agent.install` and, on success, starts the sign-in the same way a press of Sign in does. The Connect popover goes through the same sign-in, so a missing CLI lands in the same row.
- An older server without `agent.install` makes the client refuse the call; the row shows the fixed update sentence and keeps Copy command.

## Scope and non-goals

- The install runs on the device the connected Maru Server runs on. A remote device that signs in on its own keeps the on-device command panel; installing on it from here is future work.
- The install runs as a server child process, not in an app terminal. Its output is not streamed; the row shows progress text only.
- Claude Code uses its native installer. Choosing `npm i -g` when Node is present is not done.

## Security

The command comes from the catalog, never from the client. The person presses Install after seeing the command.

## Test plan

- Server: catalog covers every engine; install runs the command and re-detects; failure sentences; no run when present; one-line message with `~`; CLI parsing.
- Desktop: missing CLI gives the install state, Install continues the sign-in, failure keeps the state with reason and link, an old server shows the update sentence, the Models row strip.
- `npm run ui:audit` states `models-engine-not-installed` and `models-engine-install-failed`.
