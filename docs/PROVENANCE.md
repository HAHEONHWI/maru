# Provenance of borrowed code

Every file or snippet adapted from another project is listed here.

| Maru path | Source repo | Source path | Source commit | License / permission | Changes |
|---|---|---|---|---|---|
| _(none yet)_ | | | | | |

Notes:

- License notices for copied or adapted code also go in [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md) section (b).
- `lkh0310kr/workspace` is a **design reference** for Maru. Its author confirmed there is no license issue with Maru using it, so it does not block making Maru public. Any code copied from it is still recorded in the table above (source path, commit, what changed).
- Apache-2.0 sources (e.g. OpenMausBot) may be referenced or copied with attribution: record them here and carry their copyright and `NOTICE` text into `THIRD_PARTY_NOTICES.md`.
- `apps/desktop/src/{main,renderer}/runs/` (live run viewer) follows the terminal design of `lkh0310kr/workspace` at `b5f1771` (`apps/workspace-app/src/main/pty*`, `src/renderer/src/terminal/*`), but no code was copied. It was re-implemented for tmux and `ghostty-web`.
- Never copy vendored third-party bundles (e.g. Claude Code) from that repository.
