# 0047. Discord Rich Presence

- Status: accepted (with first implementation)
- Issue: #918
- Related: Settings → General in [DESIGN.md](../../DESIGN.md)

## Goal

The desktop app can show "using Maru" on the person's Discord profile. It is off until they turn it on. The profile never shows a bot name, a conversation title, or message text.

## User stories

- In Settings → General I can turn on "Show Maru on Discord". My Discord profile then says **Working with Maru Bots**, with **Idle** or **Working**, and a timer since Maru opened.
- Working means a bot has a running turn. Idle means none do.
- One button, **Maru on GitHub**, opens `https://github.com/chaeyn/maru`.
- Turning the switch off, or quitting Maru, clears the profile.
- If Discord is not running, Maru tries again with back-off and shows the status when Discord starts.
- Until the owner sets the Discord application id, the switch is hidden and Maru does not open a socket.

## Scope

| In                                                          | Out                                                            |
| ----------------------------------------------------------- | -------------------------------------------------------------- |
| Local Discord IPC from the desktop main process             | Discord as a chat, notification, or approval channel           |
| One fixed activity, a GitHub button, and the app-open timer | Bot names, conversation titles, message text, or party invites |
| A General setting, off by default, stored on this computer  | A server setting, or presence from the web or phone            |
| Reconnect, and updates at most every 15 seconds             | A new dependency                                               |

## Design

The application id is the constant `DISCORD_APPLICATION_ID` in `apps/desktop/src/main/discord/application.ts`. It ships empty. The owner pastes the id from the Discord developer portal and uploads a Rich Presence image whose key is `maru`. An empty id makes `available` false: the switch is not rendered, and the client never connects.

The switch state is `{ enabled }` in `discord-presence.json` under the app's user data directory. Missing or broken files read as off. IPC: `discord-presence:get`, `discord-presence:save`, `discord-presence:changed`. The snapshot is `{ available, enabled }`.

The main process speaks Discord's IPC protocol on `discord-ipc-0` through `discord-ipc-9`: `$TMPDIR` on macOS, `$XDG_RUNTIME_DIR` on Linux (the temp directory when that variable is unset), and the named pipe on Windows. It connects to the first socket that accepts, sends a version-1 handshake with the application id, and waits for `READY`. It then sends `SET_ACTIVITY`:

- `details`: `Working with Maru Bots`
- `state`: `Working` or `Idle`
- `timestamps.start`: when this app process started the presence client
- `assets.large_image`: `maru`, `assets.large_text`: `Maru`
- one button, `Maru on GitHub`, to `https://github.com/chaeyn/maru`

Those strings are the whole activity. The builder takes only "is a turn running" and the start time. Turn updates come from the run events the app already broadcasts. A running run is remembered by its id; any other state removes it. The activity changes between Working and Idle at most once every 15 seconds. Turning the switch on, turning it off, and quitting send immediately. Off and quit write `SET_ACTIVITY` with `activity: null` and close the socket. A failed connect or a dropped socket waits with the same back-off as the server connection (1s growing to 30s) and tries again while the switch is on. A ping is answered with a pong. Logs do not include the activity body or the socket path.

## Security and privacy

No bot name, conversation title, or message text is copied into a frame. The Discord user object from `READY` is ignored. The application id is not a secret, but it is not logged. The setting file is mode `0600`.

## Test plan

- Fake IPC socket: handshake, `SET_ACTIVITY` fields (details, state, timestamps, button URL), reconnect, clear on switch-off and quit.
- A run that carries a bot name and message text does not appear in any written frame.
- Empty application id: no socket, and the settings switch is hidden.
- Settings file defaults to off.
- Desktop typecheck, lint, and these tests.

## Owner step

Leave `DISCORD_APPLICATION_ID` empty in git. Fill it in a local build, and add the `maru` image in the Discord application's Rich Presence assets, before expecting the switch to appear.
