# Provenance of borrowed code

Every file or snippet adapted from another project is listed here.

| Maru path | Source repo | Source path | Source commit | License / permission | Changes |
|---|---|---|---|---|---|
| _(none yet)_ | | | | | |

Notes:

- `lkh0310kr/workspace` has no LICENSE file. The author gave verbal permission to fork and adapt; obtain written permission or a license before Maru is made public.
- `apps/desktop/src/{main,renderer}/runs/` (live run viewer) follows the terminal design of `lkh0310kr/workspace` at `b5f1771` (`apps/workspace-app/src/main/pty*`, `src/renderer/src/terminal/*`), but no code was copied. It was re-implemented for tmux and `ghostty-web`.
- MIT or Apache-2.0 code may be copied when it saves work. Add a row above and keep the license notice in the copied file.
- Never copy vendored third-party bundles (e.g. Claude Code) from that repository.
