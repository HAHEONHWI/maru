# 0046. Mac computer use

- Status: accepted (with the implementation PR)
- Date: 2026-11-25
- Issue: #850
- Related: spec [0045](0045-linux-computer-use.md), spec [0003](0003-approvals-and-safety.md), spec [0028](0028-connectors.md), ADR [0017](../adr/0017-docker-desktop-on-devices.md)

## Goal

On a Mac, a bot operates apps with the same tool names as the Linux desktop. The default backend is the agent-desktop CLI. Aside is an option, off by default, per device. When that option is on, a browser task runs through Aside and leaves no browsing record.

## User stories

- A bot renames a file in Finder and fills a form in a native app through agent-desktop.
- The same bot, with Aside turned on for that Mac, opens a page in an incognito window and acts on it. The page is not kept as a normal browsing-history entry.
- The person sees Accessibility and Screen Recording in Settings, and can open the permission guide from the app.
- `maru agent ls` lists agent-desktop when the CLI is installed. It is not a conversation worker.

## Scope

| In | Out |
| --- | --- |
| Host bridge for the shared desktop tools on macOS | A new protocol method, or a change to the Linux image |
| Device setting for Aside, default off | agent-desktop or Aside as an npm dependency |
| Permission check and the in-app guide | `agent-desktop sandbox` (ADR 0017: that VM is not this feature) |
| Approval for send, pay, delete, and post, shared with Linux | A clipboard tool |

## Coverage pre-check

This section records the interface check done on 2026-11-25 before the bridge was built. It is not a live walk of Finder, a native form, or an Aside history list.

### agent-desktop

Read from the [agent-desktop repository](https://github.com/vercel-labs/agent-desktop) and the [desktop commands](https://agent-browser.dev/desktop/commands) (page last updated 2026-11-13), including the status, permissions, observation, and mouse pages linked from there. The pin is the same release the Linux image installs: agent-desktop 1.3.1. The JSON envelope version (for example 2.6) is the result contract. `data.version` from `agent-desktop version` is the release. A plain line that contains the release is also accepted. Any other release is refused, and the action does not run.

Facts used by the bridge:

- macOS 13 or newer. The accessibility API is the default. Headless actions do not move the pointer or steal focus.
- `--headed` is a global flag and is required before hover, drag, `mouse-move`, `mouse-click`, and `mouse-wheel`. A ref click, type, set-value, or snapshot stays headless.
- Text for `type`, `set-value`, and clipboard write is passed with `--stdin`. It is not a process argument.
- Refs are qualified (`@snapshotId:eN`). Snapshot can target one app with `--app`. Interactive refs use `-i`.
- `agent-desktop status` and `agent-desktop permissions` report `granted`, `denied`, `not_required`, or `unknown`. `permissions --guide` opens System Settings and returns without waiting.
- `agent-desktop screenshot` with no path returns the image as base64 in `data.data`, plus `scale_factor`. Screen Recording must be granted for a capture.
- This bridge does not call `agent-desktop sandbox`.

### Aside

Official pages, fetched 2026-11-25:

- [Developers](https://docs.aside.com/help/developers). The CLI is installed on the machine (`aside --version`). `aside repl` runs a JavaScript snippet for direct page inspection, screenshots, and deterministic browser steps. The documented shape is one script argument, for example opening a tab. CLI sessions are removed about 15 minutes after they finish and do not appear in the browser chat list. Keeping them is an explicit `aside settings save-sessions true`. This bridge does not run that command and does not change the person's saved preference.
- [Tasks](https://docs.aside.com/help/tasks). Default mode uses the normal browser profile. Incognito mode runs the task without normal browser profile state, so it does not keep a normal browsing-history entry. The public name of this mode is Incognito. The help pages do not document a flag named `--no-history`.
- [Troubleshooting](https://docs.aside.com/help/troubleshooting). Computer Use is off until the person turns it on in Aside, and it needs Accessibility and Screen Recording for the Aside app. Tasks that run in the cloud or by remote control cannot use Computer Use.
- [Privacy](https://docs.aside.com/help/privacy). Deleting history by hand is a separate user action. It is not how this bridge avoids a record.

`aside mcp --computer-use` keeps a task on the chat list. This bridge does not use it.

`aside` and `aside exec` hand the whole prompt to Aside's agent. They are not the shared-tool interface.

Third-party notes, not official docs. A strings probe of Aside CLI 1.26.810 in [lidge-jun/aside-skill](https://github.com/lidge-jun/aside-skill) (read 2026-11-25) shows the exec session-create payload hardcodes `incognito: false` and `ephemeral: true`. The same repository's dump of a later CLI describes a built-in `chrome` skill: Chrome extension APIs for tabs, windows, and history, available inside `aside repl`. `openTab` is documented there as one argument. Because exec hardcodes incognito off, exec is not the no-history path.

No-history in this spec, given those sources:

- Do not invent `aside repl --no-history` or an environment variable that the docs do not name.
- When the device setting is on and the call is a browser task, run `aside repl` with one script argument (not a shell). The script calls `chrome.windows.create({ incognito: true, url })`, attaches the tab, performs the snapshot or action, prints one JSON line whose `history` field is `incognito`, and closes the tab.
- Values are JSON-stringified into that script. The argument list does not contain `--computer-use` or `save-sessions`.
- One-shot CLI sessions stay ephemeral. The bridge does not opt in to saving them.

The `chrome` global is the third-party interface above. If a future Aside CLI removes it, the Aside path fails closed with a short error and does not fall through to a normal window.

## Design

### Routing

Native apps always use agent-desktop, including when Aside is on. Finder and a native form are this path.

A call is a browser task when `url` is a non-empty string, or when `app` is Aside, Chrome, Safari, Arc, Dia, Firefox, or contains "browser". Browser tasks use Aside only when the device setting is on. Otherwise they use agent-desktop.

`url` must be `http`, `https`, or omitted (`about:blank` for a named browser). Other schemes are refused.

The Linux tools `desktop_shell`, `desktop_file_put`, and `desktop_file_get` are refused on a Mac. They are not run on the host. `desktop_shell` stays inside the Linux container (spec 0045).

### Session

A Mac session is a row in `desktop/sessions.json` with `backend: "mac"`. Older rows omit `backend` and stay Linux. The container field is a label `mac-desktop-<bot>`, not a Docker container. `viewPort` is 0 and `viewPath` is null, because this host session has no noVNC stream.

Start on a darwin daemon writes that row and does not call Docker. Stop, remove, and idle stop of a `mac` row do not call Docker. Idle stop still applies. Take over and hand back are the same fields as Linux.

The daemon learns its platform from the process. Tests pass a platform on the desktop context. A linux daemon keeps the Docker start path.

### Tools

Tool names stay the ones in spec 0045. `desktop.call` is still the daemon method. Its `name` is the tool without the `desktop_` prefix. `desktop_snapshot` accepts `app` and `url`. `desktop_act` accepts `app` and `url`. The Linux image ignores fields it does not use.

| Call | agent-desktop argv |
| --- | --- |
| snapshot | `snapshot -i`, plus `--app` and `--skeleton` or `--root` when those arguments are set. No `--headed`. |
| act by ref | `<action> @ref`. `type` and `set-value` add `--stdin` and put the text on stdin. `double-click` uses global `--headed`. |
| click, drag, scroll at coordinates | global `--headed`, then `mouse-click --xy`, `drag --from-xy --to-xy`, or `mouse-wheel`. |
| type, key | headed `type --stdin`, or `press` with a checked key combo. |
| screenshot | `screenshot` with no path. |

The bridge checks `agent-desktop version` before an agent-desktop action. A release other than 1.3.1 returns the install line `npm install -g agent-desktop@1.3.1` and does not run the action.

### Aside setting

The flag lives in `desktop/mac.json` as `{ "aside": false }`, written by a temp file and rename, mode `0600`. A missing file means off. It is not a field of the global settings object. `desktop.call` names `mac_status`, `mac_setting`, and `mac_guide` are handled before a session lookup. The bot id is ignored for those names. They are available on a darwin daemon.

`maru agent ls` shows agent-desktop when `agent-desktop --version` succeeds. The probe is not a worker engine. Aside is reported only on `mac_status`, so a missing Aside install does not remove other agents.

### Permissions in the app

On a darwin desktop build, Settings has a Computer use section. It shows the agent-desktop release or the pin install line, Accessibility, Screen Recording, a button that runs `agent-desktop permissions --guide`, and a checkbox labeled "Use Aside for computer use (no history)". The checkbox is off by default. When Aside is not installed the checkbox is disabled and the row says Aside is not installed. When the server is not connected the section says to connect to this Mac's Maru server.

The bridge reads permission states from `agent-desktop status`. It does not copy the rest of that output into logs or into the status text.

### Screenshots and private text

A screenshot's base64 is stored with the media store, same as Linux, and the bot sees a scale line plus a media id. The bytes are not the tool text. Snapshot text is returned to the bot and is not written to the daemon log. There is no clipboard tool. Status parsing keeps permission states only.

### Approval

`desktopCallEffect` is unchanged. A bot caller whose action would send, pay, delete, or post still throws `confirmation_required` and does not run. That includes the Mac path, because the check happens before the bridge.

## Security

- agent-desktop and Aside are spawned with `shell: false`. User text is not a host shell string.
- Aside script values are JSON-stringified. The process arguments are the `repl` subcommand and one script.
- Coordinate numbers, key combos, app names, and refs are checked before they are placed in argv.
- A Mac session never receives Docker arguments.
- Outbound send, pay, delete, and post stop for approval.
- Screenshots follow the existing media grace (24 hours) for unreferenced media.

## Test plan

- Pure tests for argv: Finder snapshot is headless and passes `--app`, Hangul is stdin, coordinate click and drag and scroll are headed, a ref click is not, Aside's script contains `incognito: true` and the url and does not contain `--computer-use` or `save-sessions`.
- Shell and file copy are refused and do not spawn.
- A release other than 1.3.1 does not run the action.
- Screenshot text has no base64. The media id is stored.
- A bot caller with text "pay" throws `confirmation_required` and does not spawn.
- Status text drops anything in the status JSON except permission states.
- The setting file defaults to off and round-trips.
- Stop, remove, and idle of a Mac session do not call Docker.
- The settings section renders the checkbox off, disables it when Aside is missing, and asks for a connection when the server is down.

A live Finder rename, a live native form, and a live Aside history check are not part of the unit suite.

## Open questions

- The `chrome.windows.create` incognito call depends on the Aside CLI's `chrome` global, which is documented by the third-party skill dump rather than by the official help page. The official no-history behavior is Incognito plus ephemeral CLI sessions.
- A live success walk on a Mac is still unmeasured here.
