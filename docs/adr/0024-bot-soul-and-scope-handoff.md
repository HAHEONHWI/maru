# 0024. Each bot keeps a SOUL, and out-of-scope requests go to the bot whose scope fits

- Status: accepted (2026-12-02: `soul.apply = auto`, `handoff.default = ask`)
- Date: 2026-12-02
- Issue: #1312, #1313
- Related: spec [0055](../specs/0055-bot-soul-and-handoff.md), spec [0052](../specs/0052-notes-vault.md) (bot memory in the vault), spec [0018](../specs/0018-bot-first-conversations.md) (bot-to-bot messages and the direct-chat handoff), spec [0043](../specs/0043-task-models.md) (Fast tier), spec [0003](../specs/0003-approvals-and-safety.md) (approvals)

## Context

A bot reads `instructions.md`, which the person writes. Nothing records what the bot learned about its own job: its scope, its recurring duties, how the person wants the work done, and where its outputs go. An import copies another tool's `SOUL.md` into `instructions.md`, and the bot never updates it.

Without a written scope, every bot takes every request. The dev bot answers a school assignment, and the assignment then sits in the dev bot's memory and compaction summaries for good. The direct-chat handoff (spec 0018) moves work only when the person names another bot.

The owner has not yet decided two approval boundaries. One is whether a SOUL change applies by itself or waits for approval. The other is whether an out-of-scope hand-off asks first or happens by itself. The design has to support either answer without changes.

## Decision

1. **SOUL is a file the bot writes through the server.** Each bot has `memory/SOUL.md`. Through the memory link of spec 0052 §6 it is `Maru/<bot>/SOUL.md` in the vault, so it shows in Obsidian. It has six fixed sections: Role, In scope, Out of scope, Ongoing work, How I work, and Where my outputs live. The whole file is capped at 4096 bytes.
2. **Instructions win.** The turn prompt loads SOUL right after Instructions, with a line saying that Instructions win on a conflict. Instructions are what the person wrote. SOUL is what the bot learned.
3. **Every change is a record.** A change goes through `maru soul set`. The server stores each change as one `soul_changes` row (section, before, after, source, status) and commits the file to the vault with the bot as author. History and revert read the rows, so they also work without git.
4. **One setting decides when a change applies.** `soul.apply` is `auto` (the proposed default) or `approve`. In `auto` a change is stored as `applied` and recorded in SOUL history with View and Revert (no chat row is posted, #1539). In `approve` it is stored as `pending` and posts a chat row so the person knows to act. Both modes use the same row and the same apply step, so changing the setting changes only the first status of a change.
5. **Untrusted text cannot become a standing instruction.** Role, In scope, Out of scope, and How I work change only in a turn the person started. `maru soul set` refuses text that repeats a long span of a tool result or a bot message from the same turn. The compaction pass that proposes SOUL changes reads only the person's messages and the bot's replies, never tool results.
6. **A Fast-tier check routes a direct message before the turn.** For a person's message in a bot's `main`, a Fast-tier call reads the message and the roster of live bots with their scopes. It returns either `keep` or a list of parts, each part with a target bot and a short reason. A bot's scope is its SOUL In scope and Out of scope. Until a bot has those, the scope is its name and the start of `instructions.md`.
7. **The server hands over the person's own words, and the sending bot never reads them.** When a message goes to another bot, the server delivers the person's text (or the part meant for that bot) through the `bot.message` handoff path, and the reply comes back as the existing linked card. The sending bot's turn does not run for that part. Its context shows one line, `Handed <topic> to <bot>`, in place of the text, so the content never reaches its memory, its compaction summaries, or its SOUL. This replaces the brief the bot writes in the direct-chat handoff (#1036), because writing a brief would mean the sending bot reads the content.
8. **One setting decides whether a hand-off asks first.** The per-bot field `handoff` is `ask`, `auto`, or `off`. When it is unset the bot follows the account setting `handoff.default`, which is `ask` (the proposed default). `ask` shows a card with Hand over and Keep here. `auto` hands over at once and shows a muted row with Undo. Both modes use the same routing result and the same hand-off step.
9. **Some messages are never routed.** A message that names the current bot, an answer to a card or an approval, routine runs, wakes, Worker reports, bot-to-bot messages (including hand-offs), and team conversations are never checked. When Fast has no model, the check times out, or only one bot is live, the message stays with the bot, as it does today.

## Consequences

- Either owner answer is a change of one default value: `soul.apply` to `approve`, or `handoff.default` to `auto`.
- A routed message costs one Fast-tier call before the turn starts, with a time limit, and the message stays with the bot when that limit passes.
- An Undo after the receiving bot has started its turn stops that turn, but anything that bot already wrote to its own memory stays there.
- An import puts the source's `SOUL.md` into `memory/SOUL.md` and no longer joins it into `instructions.md`.
- The SOUL format is fixed. A section the person adds by hand in Obsidian is kept and loaded, but `maru soul set` cannot change it.
- Not in this decision: a SOUL shared between bots, routing inside team conversations, and automatic hand-off for messages from other bots.
