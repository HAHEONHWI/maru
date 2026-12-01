# 0053. A bot asks for a secret with a secret card

- Status: accepted (with first implementation)
- Milestone: after M2
- Issue: #1266
- Related: spec [0039](0039-choice-card.md) (a card that ends the turn), spec [0042](0042-run-card.md) (the run card and `device exec --interactive`), spec [0028](0028-connectors.md) (connector key fields), spec [0044](0044-models-page.md) (API key accounts)

## Goal

When a bot needs an API key or a token, the only path today is `maru device exec --interactive`: a terminal card that runs a shell `read`. Paste does not work there, the person sees a raw shell command instead of a form, and bots write ad hoc scripts to store the value.

A bot posts a **secret card** instead. The person pastes the value into a masked field. The value goes from the app straight to Maru Server, which seals it at the target. The bot gets only Saved or Cancelled.

## User stories

- My bot needs an Anthropic key. It posts a card titled "Anthropic API key" with the reason and "Stored in account:anthropic/work". I paste the key, press Save, and the card shows `••••` and the last four characters. A new API key account appears in Models, and the bot's next turn starts with "Saved: Anthropic API key is stored in account:anthropic/work."
- I do not want to give the key. I press Cancel. Nothing is stored, and the bot is told "Cancelled".
- I come back an hour later. The card says Expired, and Save is gone.

## Scope / non-goals

| In | Out |
| --- | --- |
| `maru ask --secret`, the `secret` field on an assistant message, `secret.answer` | Showing a saved value again |
| Targets `account:<id>`, `account:<provider>/<id>`, `connector:<connector>/<label>:<field>` | `device:<device>:<path>` and `env:<name>` targets, `--check <kind>` validation (follow-up issue) |
| The desktop card: masked field, paste, show and hide, Save, Cancel, error, saved, cancelled, expired | Paste in the in-chat terminal card (#1144) |

## Design

### Data

An assistant message may carry `secret`:

```ts
secret: {
  label: string               // 1 to 80 characters
  reason: string              // 1 to 200 characters, one line
  target: string              // account:… or connector:…, at most 300 characters
  expiresAt: string           // ten minutes after posting, like an approval
  outcome?: { by: "saved"; last4: string } | { by: "cancelled" } | { by: "expired" }
}
```

`last4` is the last four characters of a value of at least 12 characters, and empty for a shorter value. The row is stored with `post: "reply"`, and its `text` is a plain-text copy for clients and the model context of the next turn:

```text
Anthropic API key

To answer with Claude

Stored in account:anthropic/work
```

### Targets

| Target | What Save does |
| --- | --- |
| `account:<id>` | Replaces the sealed key of that API key account |
| `account:<provider>/<id>` | Adds an API key account with that provider, labelled with the card's label, or replaces the key when it exists. `openai-compatible` needs a base URL, so it is refused |
| `connector:<connector>/<label>:<field>` | Seals that secret field of the connection with that label and keeps its other fields. When no such connection exists and the field is the connector's only secret field, it adds the connection |

The server checks the target when the card is posted and again on Save, so a bot learns at once that a target is wrong, and a card whose target went away fails on Save with an error the person sees on the card.

### Asking

`maru ask --secret <label> --to <target> "<why>"` runs inside a turn. It calls `conversation.post` with `post: "secret"` and `secret: { label, reason, target }`. The server checks the target, stores the card, marks it unread, raises a reply notice, writes an audit row `secret.ask` for the bot, and ends the turn as `done`, like a choice card. `--secret` cannot be combined with `--run` or `--option`.

### Answering

`secret.answer` takes `{ by: "save", message, key, value }` or `{ by: "cancel", message, key }` and returns the card.

- A bot caller is refused. The bot gate refuses the method before it runs.
- An answered card returns itself unchanged. A second Save does not write again.
- A card past `expiresAt` is stored as `expired`, and the call fails with `conflict`.
- Save writes the value to the target. On failure the card stays open and the error goes back to the person. On success the card stores `saved` with `last4`, an audit row `secret.save` names the person, and the person's next message "Saved: <label> is stored in <target>." starts the bot's next turn.
- Cancel stores `cancelled`, writes `secret.cancel`, and posts "Cancelled: <label>. Nothing was saved."

`maru secret save <message>` reads the value from stdin (a masked prompt on a terminal), and `maru secret cancel <message>` cancels, so the method has a command like every other one.

### Desktop

The card is drawn in place of the bubble (DESIGN.md, Secret card). The label is the title, then the reason and the target. The field is a password input where paste works, with a show and hide toggle. Save and Cancel use the run card's buttons. A double click sends once. A refusal is shown on the card and Save works again. The field is cleared after Save. A saved card shows `••••` and the last four characters, and cancelled and expired cards show their state with no field.

`npm run ui:audit` states: `secret-card-open`, `secret-card-error`, `secret-card-saved`, `secret-card-cancelled`, `secret-card-expired`.

## Security & approvals

The value travels only in `secret.answer` from the person's client to the server and into the sealed store. It is never put in a message, a turn, an event, an audit row, the model context, or a log. The bot gate refuses `secret.answer` from a bot, so a bot cannot fill its own card. Audit rows record who asked (`secret.ask`, `bot:<id>`) and who answered (`secret.save` or `secret.cancel`), with the target and never the value.

## Test plan

- `apps/server/src/conversations/secret-card.test.ts`: `maru ask --secret` posts a card and ends the turn; Save adds an API key account; the value is in the sealed store and not in any database row, any file under the data directory, the daemon's stderr, the messages, or the model requests; a second client sees the saved card; an existing account key is replaced and a short value hides its last characters; a connection field is sealed and the other fields kept; Cancel stores nothing and tells the bot; an expired card is refused and stored as expired; an unknown target is refused before posting; a bot cannot answer.
- `packages/protocol`: samples for `conversation.post` with `secret`, `secret.answer`, and a message with a saved card.
- `apps/desktop/src/renderer/assistant/SecretCard.test.tsx`: masked field, show and hide, one call for a double click, Cancel, a refusal that can be retried, and the saved and expired states.

## Open questions

- Should `device:<device>:<path>` write through a new device method that takes the value in the request body, so it never sits in a command line or a file on the primary?
