# @chaeyn/maru-memory-import

Converts a Grok Bot export into files you review before moving them into
OpenClaw, as described in [spec 0004](../../docs/specs/0004-memory-and-profile.md).
The package holds no user data. Run it on the home server against a private folder.

## Usage

```sh
npm run build -w @chaeyn/maru-memory-import
node packages/memory-import/dist/cli.js ~/private/grok-export --out ~/private/openclaw-import
```

The input folder holds the `grok-bot-export-*.json` files (`format: "grok-bot-export"`, `version: 1`).
Bots split across several files, such as `assistant-part1` and `assistant-part2`, merge by name.
The command prints counts only.

## Output

| Path | Content |
|---|---|
| `USER.md` | Shared profile candidates from `user_facts`: preferences and profile lines in imperative form, each followed by `<!-- observed: DATE \| status: active -->` and the source bots |
| `agents/<agent>/MEMORY.md` | That bot's memories and non-profile facts, each with its as-of date |
| `agents/<agent>/memory/YYYY-MM-DD.md` | `[journal]` memories and `[shared_journal via …]` facts |
| `skills-and-routines.md` | One proposed `openclaw cron add` (or hook) per Grok routine, plus a deduplicated skill inventory. Nothing is created. |
| `redactions.md` | File and field of every value that looks like a secret. Values are never written. |
| `summary.json` | Input and output counts |

Entries whose field contains a secret are dropped. A routine whose instruction
contains a secret keeps its schedule, and its prompt summary is withheld.
Duplicates merge after normalizing dates, tags, punctuation and the leading
"The user"; the newest observation wins. Near-duplicates and contradictions stay
for a person to resolve, as the spec requires.

## Safety rails

- Refuses to write anywhere under `~/.openclaw`.
- Refuses an output folder that contains, or sits inside, the input folder.
- Refuses a non-empty output folder it did not create. On rerun it replaces its own previous output.
- Creates folders `0700` and files `0600`.
