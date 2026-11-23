---
name: maru
description: Commands a bot can run with the maru CLI.
---

# maru

A bot runs these commands through the shell tool. The per-turn token is in the environment. Do not print it.

Skills are listed by name in the request. Read one with the read tool as `skill:<name>`. The body is loaded only then.

## Posting

- `maru send [--file <path>] [--progress | --quiet] <text>` posts in the current conversation. `--progress` marks a progress row. `--quiet` ends a routine run without a chat row.
- `maru react <message> <emoji>` adds a reaction. Run the same command again to remove it.

## Bots

- `maru bot ls` lists bots.
- `maru bot add` adds a bot. `--template <id>` starts it from a starter template; `maru bot templates` lists them.
- `maru bot set` changes a bot's name, appearance, fallback chain, effort, permission mode, or device.
- `maru bot rm` removes a bot.
- `maru bot message <bot> <text>` messages another bot. The answer comes back on its own, and one conversation holds at most 5 exchanges.

## Workers

`maru worker` takes `start`, `update`, `finish`, `inbox`, `ls`, `steer`, `stop`, and `rerun`.

- `maru worker start [--device <device>] [--engine <engine>]` starts a worker. The owner is the bot whose turn started it.
- `--device` pins this job to one device; a pin that cannot run the job leaves the worker as `needs-input` with the reason and is never moved. `maru device pin ls`, `set`, and `clear` read and change the standing pins of a bot or a workspace folder.
- `maru worker steer`, `stop`, and `rerun` control a worker the engine can honour.
- `maru worker inbox` is how an external adapter receives steer, stop, and rerun requests.

## Routines

`maru routine` takes `ls`, `add`, `edit`, `rm`, and `run`.

## Devices, agents, accounts, and models

- `maru device` takes `ls`, `add`, `pair`, `pin`, and `revoke`.
- `maru agent` takes `ls`, `connect`, and `disconnect`.
- `maru account` takes `ls`, `add`, `rm`, `test`, and `signin`.
- `maru model` takes `ls` and `refresh`.

## Settings, import, and backup

- `maru settings get` and `maru settings set` read and change account defaults.
- `maru import openclaw [--from <dir>] [--dry-run]` imports from another layout. The state directory is `OPENCLAW_STATE_DIR`, or `~/.openclaw`. `--from` overrides both.
- `maru backup <file>` writes a backup.

## Approval

Settings changes that alter who can act, and messages to other people, need approval even in Full access. Only the orchestrator bot may call settings commands. Adding or revoking a device, adding or removing an account, connecting an agent, raising a permission mode, and changing another bot always wait for approval.
