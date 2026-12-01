# 0042. A bot posts a command the person can run with one press

- Status: accepted (with first implementation)
- Milestone: after M2
- Issue: #779
- Related: spec [0027](0027-maru-server.md) (§2.3 turns, `conversation.post`), spec [0039](0039-choice-card.md) (the choice card and the turn that ends on the card), spec [0028](0028-connectors.md) (draft cards and approval rows)

## Goal

A bot sometimes needs a `maru` command run on the primary as the person: writing the shared profile, adding a hook, or anything else the bot itself must not do. Today the bot prints the command and the person copies it into a terminal.

A bot posts a **run card** instead: the exact command, a one-line reason, and the buttons Run and Dismiss. Run executes that command once. The output comes back into the conversation as the person's next message, so the bot continues.

## User stories

- My bot wants to save a preference. It posts `maru profile write --text "Likes tea"` with the reason "Save a preference". I press Run. The profile is written, the card shows exit code 0 and locks, and the bot's next turn sees `wrote profile`.
- The command on the card is not the command I meant. I press Dismiss. Nothing runs, the card says Dismissed, and the bot is not woken.
- I leave the card. It expires and shows Dismissed, the same as if I had dismissed it.
- A client that does not draw run cards shows the reason and the command as text.

## Scope / non-goals

| In | Out |
| --- | --- |
| `maru ask --run`, the `run` field on an assistant message, an approval of kind `run` | An arbitrary shell command, a shell pipeline, or a second press of Run |
| Run and Dismiss on desktop and web, the exit code after Run | Editing the command on the card |
| The plain-text copy in `text` | A run card posted from outside a bot turn |

## Design

### Data

An assistant message may carry `run`:

```ts
run: {
  command: string             // 1 to 4000 characters, the exact maru command
  reason: string              // 1 to 200 characters, one line
  binding: string             // sha256 hex of the command, 64 characters
  approval: string            // the approval row
  outcome?: { by: "ran" | "failed"; exitCode: number } | { by: "dismissed" }
  device?: string             // a device card: the command runs there, in a terminal (#957)
  exec?: string               // set while that terminal is open (terminal.open target exec)
}
```

`outcome` is absent while the card is open. The row is stored like any assistant message, with `post: "reply"`, and its `text` is a plain-text copy:

```text
Save a preference

maru profile write --text "Likes tea"
```

Anything that reads only `text` shows that copy: the model context of the next turn, previews, notifications, and `maru conversation read`. A desktop build from before this spec refuses a frame with the new field, like every protocol change, and needs the update that draws the card.

The approval row uses kind `run`. Its `detail` is the exact command, its `binding` is the same hash, and its `tool` is the command clipped to 200 characters so the existing label fits. The decision is `allow-once` for Run and `deny` for Dismiss, the same decisions an ask approval already uses. The row is inserted directly. It is not a waited approval: ending the turn would deny one of those, and a run card ends the turn immediately.

### Posting

`maru ask --run "<command>" "<why>"` runs inside a turn. It calls `conversation.post` with `post: "run"` and `run: { command, reason }`. The CLI and the method both refuse a command whose first token is not `maru`, a command that contains a shell metacharacter (a pipe, an ampersand, a semicolon, an angle bracket, a backtick, a dollar sign, a backslash, or a newline), an unmatched quote, a command over 4000 characters, a blank reason, a reason over 200 characters, or a reason that spans more than one line. `--run` cannot be combined with `--option`.

The server stores the card and the approval, marks the message unread, raises a reply notice, writes an audit row `tool.ask` for the bot, and ends the turn as `done`. The card is the turn's reply, so no reply row follows. The bot's skill text and the per-turn command list tell it to use `maru ask --run` when a maru command has to be run by the person, and to write nothing after it.

The binding is `approvalBinding` of `{ address: "maru", tool: "run", arguments: { command } }`, the same canonical hash an approval already uses.

### Run and Dismiss

Run calls `approval.resolve` with `allow-once`. Before the row leaves `pending`, the server checks that the hash of the stored command still equals `binding`, and that the message carries that same command and hash. A command changed after posting is refused with `invalid_params` and the card stays open. The desktop treats `conflict` as already resolved, so a changed command does not use that code.

The winner of the pending update runs the command once, on the primary, as the person: the nested `maru` call has no turn token, so it is a local caller and not the bot. The command is the stored argv, not a shell. Exit 0 locks the card as `ran`. Any other exit locks it as `failed` and still posts the output, so the bot can continue. The output is redacted (a line that looks like a token, a password, or a key becomes `[redacted]`), trimmed, and cut at 4000 characters with `… trimmed`. Empty output is `(no output)`. The text is posted with `conversation.send` as the person's next message, which starts the bot's next turn.

Dismiss calls `approval.resolve` with `deny`. The card's outcome becomes `dismissed`. An approval that expires is concluded the same way, with no decided-by, and the card shows Dismissed. Neither one starts a turn.

After Run the card shows `Exit N` and locks on every client through the message event. A second resolve does not run the command again.

### A command on a device (#957)

`maru ask --run "<command>" --device <device> "<why>"` posts a card whose command may be any program with its arguments, still without shell syntax. The card carries `device`, and the binding hashes `{ command, device }`, so Run cannot move it to another device. Run starts the command as an interactive `device.exec` (spec 0027 §2.9, Running a command on a device) and returns at once. When the window is open the card gains `exec`, and the app draws the terminal inside the card; the person answers prompts there. When the command ends the card locks with the exit code, and the tail of the terminal, with each typed line hidden, arrives as the person's next message. A bot's `maru device exec --interactive` posts the same card already running: it has `exec` and a Skip button. While the card waits, the composer shows a notice instead of the queued-message strip, and a chat reply cancels the exec and reaches the bot (spec 0027 §2.9).

### Desktop and web

The card is drawn in place of the bubble (DESIGN.md, Run card). Desktop and web share that renderer. The reason is the title. The command is a monospace block that scrolls when it is long. Run and Dismiss use the same buttons as a draft card's Send and Discard. A double click resolves once. The buttons stay disabled, labelled Running… or Dismissing…, until the message arrives with an outcome. A refusal is shown on the card and the buttons work again. A run approval is tracked so Run can resolve it, and it does not join the ask dock.

A device card's Run reads Run in terminal, with a line under the command saying that what the person types stays out of the chat. While `exec` is set the card shows Waiting for your answer in this terminal, a line saying that replying in chat also cancels it, a terminal in control mode, and a Skip button that cancels the exec and tells the bot it was skipped.

`npm run ui:audit` states: `run-card-open`, `run-card-ran`, `run-card-failed`, `run-card-dismissed`, `run-card-device`.

## Security & approvals

Only a `maru` command can be posted. The press runs the command whose hash was stored, once, as the person on the primary, not as the bot and not through a shell. Output is redacted before it is posted. Audit rows record who posted the card (`tool.ask`, actor `bot:<id>`) and who ran or dismissed it (`tool.allow-once`, `tool.deny`, or `tool.expire`).

## Test plan

- `apps/server/src/conversations/run-command.test.ts`: argv of a quoted `maru` command, the binding, refusals for a non-maru command, shell syntax, an unmatched quote, a long command, and a reason that is blank or more than one line. Output is redacted and trimmed. The CLI refuses a non-maru command and `--run` combined with `--option`.
- `apps/server/src/approvals/run.test.ts`: Run applies `maru profile write` once and the next turn sees the output; a changed command cannot be run; a non-maru command is refused at post; a failed `maru` command locks with its exit code and still posts the output; Dismiss and expiry lock the card as dismissed and do not start a turn. Audit rows name the bot and the device.
- `apps/desktop/src/renderer/assistant/RunCard.test.tsx`: the command, one resolve for a double click, Dismiss, a refusal that can be tried again, and the ran, failed, and dismissed states.
- `apps/desktop/src/main/server/approvals.test.ts`: a run approval resolves and stays out of the ask dock.
- `apps/server/src/exec/device-exec.test.ts`: a device card binds its device, Run opens the terminal on a joined device, and the typed line stays out of the posted output and every stored row; a card for an unknown device is refused.
- `npm run ui:audit` states `run-card-open`, `run-card-ran`, `run-card-failed`, `run-card-dismissed`, and `run-card-device`.
