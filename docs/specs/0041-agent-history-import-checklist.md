# Agent history import checklist

The rehearsal in `apps/server/src/import/agents/rehearsal.test.ts` runs Claude Code, Codex, and Grok Bot on synthetic fixtures. This list is for the real run, which the owner does on the owner's machine before calling the import done. See [spec 0041](0041-agent-history-import.md).

Grok Bot has three inputs. The bundle zip is the main one. The app data folder (`--from`) and the older `grok-bot-export` JSON (`--export`) are the fallbacks. One command may pass more than one of them. The rehearsal covers all three.

## Before the run

- Run `maru backup <file>` and keep the file. The import writes into the Maru data directory.
- For Claude Code and Codex, the bot named by `--bot` must already exist and must not be archived. Grok Bot does not take a bot.
- Run the dry run first and save the report. The real run must print the same report.

```text
maru import claude-code --bot <id> [--from <dir>] --dry-run
maru import codex --bot <id> [--from <dir>] --dry-run
maru import grok-bot [--bundle <zip>] [--from <dir>] [--export <dir>] --dry-run
```

## Read the report line by line

The report is a table of counts, then a list of skipped items. A skipped line has the shape `- <kind> <item>: <reason>`.

| Line | What it counts | When source and imported may differ | What to check by hand |
| --- | --- | --- | --- |
| `sessions` | Claude Code session files, or Codex rollout files | A session a Maru Worker already ran, a duplicate Codex id, or a rollout whose first line is not `session_meta` | The `session` lines |
| `messages` | User and assistant rows | They match. A skipped tag or a line that did not parse is not a row | The `transcript` and `compaction` lines, for context |
| `steps` | Tool steps | They match | The same lines |
| `memory files` | Instruction and memory files | A secret is withheld, a file is not text, or an existing file was left in place | The `secret` and `file` lines |
| `skills` | Skill folders, commands, and prompts | A skill exists, is too large, has a bad name, or holds a secret | The `skill` and `secret` lines |
| `bots` | Grok Bot bots from the app folder, the export, and the bundle | A deleted bot, a bot with no usable name, or a profile that is not text | The `bot` and `file` lines |
| `memories` | Export memory strings | A memory that held a secret | The `secret` lines |
| `facts` | Fact lines written for a bot | A fact that held a secret, or a file left in place | The `secret` and `file` lines |
| `episodic days` | Episode days | A bad date, or a day whose text held a secret | The `file` and `secret` lines |
| `routines` | Routines from the export and the bundle | An event trigger, a schedule Maru cannot store, or an instruction that held a secret | The `routine` and `secret` lines |

`sessions`, `messages`, `steps`, `memory files`, and `skills` are the Claude Code and Codex rows. `bots`, `memories`, `facts`, `episodic days`, `routines`, and `skills` are the Grok Bot rows. A zero that the owner expected to be larger is still a miss: read the skipped lines before running it for real.

Each skipped line has one of these kinds:

- `session`: a session left out. `a Maru Worker` is expected. `unsupported format` and `duplicate session` mean that rollout was not imported. Check that the file is one the owner can spare.
- `subagent`: a Claude Code subagent transcript. Expected. The parent session shows the call as a step.
- `compaction`: a Claude Code compact summary. Expected. It is not a message.
- `transcript`: a line that did not parse, or a file that could not be read. The rest of that file still imports. Open the file at the named line if the count looks short.
- `bot`: a Grok Bot bot left out. `deleted` is expected. `name` means the bot had no usable name.
- `routine`: a routine left out, or a bundle routine whose `on` flag was noted. The row stays disabled either way. An event trigger, a one-shot, or an unconvertible schedule stays in the report and is not created.
- `skill`: a skill left out, or a Grok Bot export skill listed by name only. `exists` means the account already has that name with other content. The export inventory has no skill body, so those lines are names, not copies.
- `file`: a file left in place, not text, or refused (a path that escapes, a link, a file that is too large). A file left in place is expected when the owner edited it after an earlier run. The new bytes are under `import/<source>-<date>/files/`.
- `secret`: a file or field withheld because it looked like a secret. Expected, and no action. The value is not in the line. A bot whose instructions were withheld can still be imported with empty instructions.
- `skipped`: a built-in or vendor folder the spec counts and does not copy, one line per folder. The readers shipped with this checklist leave those folders unread and do not emit the line. Expected, and no action.
- `trigger`: a bundle task started by an event. Maru has no equivalent. Expected, and the task is not created.
- `group`: a bundle group that could not become a team. Check the lead and the members.

## The real run

- Run the same command without `--dry-run`.
- The report must equal the dry run, line for line. If it does not, stop and read the difference.
- Run it a second time. The report is the same and the counts do not move. Nothing new is imported.

## Pass

- Every count that differs from its source has skipped lines that explain the difference.
- Every skipped line is either expected above or has an issue that names it.
- No secret from the source appears in the report, the data directory, the log, or an import event.

## After

- Imported Claude Code and Codex sessions are finished Workers of the bot the owner picked. They do not enter that bot's main conversation.
- Grok Bot routines are disabled. The owner turns on each one that should run.
- Copied memory stays under `memory/imported/<source>/`. It is not in the prompt until the owner moves lines into Facts or Profile.
