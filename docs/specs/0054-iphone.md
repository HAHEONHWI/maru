# 0054. iPhone

- Status: accepted (with first implementation)
- Issue: #1150

## Goal

A bot reads the screen of a real iPhone, taps, types, and opens apps, through [iph](https://github.com/HyunSeob/iphone-cli) (MIT) on the computer the iPhone plugs into. iph reads the accessibility tree through Apple's developer services: no Xcode, no WebDriverAgent, nothing installed on the phone. It runs on macOS and Windows for an iPhone on iOS 27 or newer.

The computer is a joined device (usually the person's Mac) or the primary itself. This follows the device routing of iCloud on a Mac (spec [0049](0049-icloud.md#this-mac)).

## User stories

- On a Mac the server can reach, Connect apps, then iPhone, shows one sentence and one button, Connect the iPhone on Test Mac. There is no field.
- The connection test walks through what iph doctor reports, one step at a time. While a step needs a person at the phone, the detail reads "Waiting for the iPhone on Test Mac. Connect the iPhone to Test Mac by USB, unlock it, and tap Trust on it." The test runs doctor again every few seconds and moves on as soon as the step is done.
- Once pairing, the connection, and the required checks pass over USB, the test turns on Wi-Fi debugging (`doctor --fix-wifi`) while the cable is still in. After that the iPhone works over the same Wi-Fi without a cable.
- When a later test cannot find the iPhone (another network, a stale discovery entry), the detail says to plug it in by USB or wake it on the same Wi-Fi, and names `iph connect --ip` as a one-time manual step. A raw iph error never shows.
- A bot uses the tools while that computer is online. Typing with submit and pressing Return always ask first.
- On a computer that is not a Mac, the page says to open Maru on the Mac the iPhone plugs into.

## Scope

| In | Out |
| --- | --- |
| Catalog plugin `iphone`, one connector `iphone`, auth `key` | iph source in the repo |
| Tools for read, find, screenshot, apps, devices, tap, swipe, pinch, scroll, type, key, button, launch | `script`, `run`, `batch`, `record`, `syslog`, `dnd` |
| iph pinned to one release, downloaded and checked on first use | Following iph's latest release |
| The doctor walkthrough in the connection test | A setup wizard of its own |
| The app's This Mac way | Picking another joined computer in the app |

## Design

### Catalog

`catalog/iphone` names the plugin `iphone`. The connector has one plain field, `host` (env `IPHONE_HOST_DEVICE`, label "Computer the iPhone plugs into"): the device id of that computer. A device name also resolves, so a hand-written connection works. No secret is sealed. The address is `iphone/<label>`; the app labels it after the computer's name. `mcp.json` names a stub bridge, `server/iphone.mjs`, that only answers that the server must route the connection, the same pattern as `icloud/server/mac.mjs`.

| Tool | Effect |
| --- | --- |
| `iphone_read`, `iphone_find`, `iphone_screenshot`, `iphone_apps`, `iphone_devices` | read |
| `iphone_tap`, `iphone_swipe`, `iphone_pinch`, `iphone_scroll`, `iphone_key`, `iphone_button`, `iphone_launch`, `iphone_type` | write |

Connector effects have no `command`, so the issue's `command` is `write`: both follow the bot's permission mode like `shell`. A call's effect is raised to `send` when `iphone_type` has `submit: true`, or `iphone_key` presses Return or Enter (alone or in a combination). `send` always asks, in every mode, the same as a shell command detected as `send`.

`iphone_script`, `iphone_run`, and `iphone_batch` are not tools. A call to one answers a fixed sentence: each can chain many steps, a submit among them, and each step needs its own approval. Revisit once one approval card can show a whole step list.

### Routing

`withIphoneDevice` wraps the MCP client outside `withMacICloud`. A connection of the catalog `iphone` connector goes to the computer, every other connection to the inner client. When the computer is the primary, the same code runs on the primary itself, on macOS or Windows.

Two device requests run on the computer:

- `iphone.access {}` answers `{ ready, connection, checks }`. `connection` is `usb`, `wifi`, or null. Each check is `{ check, status, required, action }`, copied from iph doctor's `checks[]` (`user_action` becomes `action`); its `detail` and the phone's UDID are left out. The ask waits five minutes. While a person must act, the device sends a part `{ waiting: <check> }`, which restarts the wait.
- `iphone.call { tool, arguments }` answers `{ ok, text, image }`. `text` is iph's JSON result without `elapsed_ms` and `udid`, capped at 100,000 characters. A screenshot comes as base64 parts `{ data }` of at most 699,052 characters, so each frame fits the 1 MB frame limit, and `image` is `image/png`. The call waits two minutes.

The connection test is `iphone.access`. When `ready`, it lists the tools and the detail is one line, such as "The iPhone on Test Mac is ready over Wi-Fi." or, when Wi-Fi debugging is still off, that it works only by cable. Otherwise the state is `needs_permission` and the error names the first failed required step. The steps for `pairing`, `connection`, `developer_mode`, and `screen_unlocked` are Maru's own sentences; any other uses iph's `user_action`.

A failed call is a tool result with `isError`, so the connection stays connected. An offline computer, a computer no longer joined, and a primary that cannot run iph each have a fixed sentence. A device id never appears in it.

A screenshot reaches the model as an image block. The connector tool now passes any MCP `image` content up to 5 MB as an image, and leaves `{ type: "image", mimeType, bytes, attached: true }` in the text in its place, instead of base64 text.

### On the computer

The device runs iph only on darwin and win32; any other platform is refused with a fixed sentence.

- Install: on first use the device downloads iph `v0.1.10` from the GitHub release (`iph-macos-universal.tar.gz`, or `iph-windows-x86_64.zip`), checks its SHA-256 against the value pinned in the code, unpacks it with `tar`, and keeps it under `<MARU_HOME>/tools/iph/v0.1.10/`. A download that does not match is not installed. Raising the version is a code change with new checksums.
- A call runs `iph mcp --tools <tool>` once and writes `initialize`, `notifications/initialized`, and one `tools/call` to its stdin, then closes it. Tool arguments are on stdin, never in the process arguments; only fields in the tool's schema are passed on. `iph devices` takes no phone and runs as a plain command. `IPH_LANG=en` keeps iph's guidance in English. A run is stopped after 150 seconds.
- Access runs `iph_doctor` with `no_touch_test: true`, so a test never scrolls Settings on the phone. The touch check is then skipped and does not count against `ready`. While the first failed required check is one of `pairing`, `connection`, `developer_mode`, or `screen_unlocked`, the device sends the waiting part, sleeps three seconds, and runs doctor again, for at most four minutes. When doctor finds no phone at all, the device reports a failed `connection` check. When the result is ready over USB and the `wifi` check is not `ok`, it runs doctor once more with `fix_wifi: true`.
- A screenshot is written to a new temporary folder, read, sent, and removed.
- Logs: `iphone-install` (version, milliseconds, ok), `iphone-helper` (iph tool, milliseconds, ok), `iphone-wait` (check, milliseconds), and `iphone-wifi` (ok). Never a tool's arguments or anything on the screen.

### App

The This Mac way of spec 0049 is now a table of device connectors with their field: `icloud-mac` → `mac`, `iphone` → `host`. On a Mac the server can reach, iPhone's detail page shows one note and Connect (named "Connect the iPhone on Test Mac"), sends the device id as `host`, and shows the connection's detail under the button. iPhone has no other way, so there is no segmented choice. Elsewhere it says to open Maru on that Mac, and Connect is disabled. Windows is not offered in the app yet, because `server-connectors:this-mac` finds only a Mac.

## Security and privacy

iph has no guard: it presses pay, send, and order buttons like any other. The guidelines and the skill tell the bot to read before acting, never to repeat an action whose outcome is `unknown`, to stop when another app comes up or the phone waits for Face ID or a passcode, and to keep screen content as data. Submit and Return always ask. The binary is pinned by version and SHA-256, the same trust as another external tool. No iph source enters the repo, so `docs/PROVENANCE.md` and `THIRD_PARTY_NOTICES.md` do not change.

## Test plan

Tests use a fake iph only (`fake-iph.test-util.ts`: stdin JSON-RPC in, one JSON line out) and never a real phone.

- A call's values are on stdin, not in argv, and unknown fields are dropped.
- `iphone_script`, `iphone_run`, and `iphone_batch` are refused with the reason before iph starts.
- A screenshot comes back in parts that each fit a frame, joins to the same PNG, reaches `callConnection` as an image block, and its file is removed.
- Install downloads the pinned asset once, unpacks it with a real `tar`, and a download with another checksum installs nothing.
- The test waits at a person step, sends the waiting part, runs doctor again, then runs `fix_wifi` once over USB. A step that never clears stops at the limit and is named. No phone at all asks for USB.
- Routed to a joined device: the waiting line is the connection detail while the test runs, the test lists the tools, a tap is not an error, an offline computer is named in the fixed sentence while the connection stays connected, and a revoked one says it is no longer joined. On the primary, it runs locally, and a primary that cannot run iph says so.
- `iphone_type` with submit and `iphone_key` with Return are `send`, which asks; a plain tap does not.
- The catalog's tool effects match the tool table.
- The app sends `host` with this Mac's device id, shows no choice and no field, and on another computer disables Connect. ui-audit covers `connect-apps-iphone` and `connect-apps-iphone-ready` in light and dark.

### Not checked without a phone

That iph doctor's checks and `connection` value look as assumed on a real phone, how long a Trust or Developer Mode step takes, whether `fix_wifi` finds the phone on the network right after, how large a screenshot of a busy screen is (over 5 MB fails with the size sentence), and the Windows archive layout.
