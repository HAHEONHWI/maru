# 0044. Models page

- Status: accepted (with the implementation PR)
- Milestone: P (public alpha) / desktop
- Issue: #840
- Related: spec [0019](0019-model-accounts.md), spec [0034](0034-account-usage.md), spec [0043](0043-task-models.md)

## Goal

Replace Settings → Account with a Models page. Providers is one card: each connected account is a row, and the last row connects another provider. Task models stay in this same settings section and are specified by spec 0043.

## User stories

- I connect a Claude subscription and an API key from the app, without a terminal and without typing a label.
- One account of a provider shows only the provider name. A second account of that provider adds the email or the plan so I can tell them apart.
- Each subscription row has a status label in one column. A usage ring sits beside that label only when a fraction is known. An API key or a plan with no reported usage shows the status and no ring. Needs sign-in, signed out, or an error shows the reason in that same column.
- Usage windows are behind the row menu. The ring uses the usage already on the account snapshot, including the last fraction from this session when a refresh has not brought a new one.
- Sign out and Sign in again are on the row menu. The sidebar does not show usage rings.

## Scope

| In | Out |
| --- | --- |
| Providers card, Connect popover, monochrome marks, row menu | Task model tiers (spec 0043) |
| Derived display name on the desktop and in `maru account` when `--label` is omitted | A new protocol field. `account.add` still requires a label; the app sends the derived name |
| Sign-out for every engine `maru account signin` supports, from the desktop | Vendor CLI logout. The desktop disconnects the agent, drops the sealed `engine:<engine>` secret, and keeps or hides the row locally |
| Usage ring from the account snapshot, with a session cache | Calling `usage.list` or a vendor usage URL from this page |

## Providers

One `.settings-card`. One row per grouped account (same identity on two devices is one row).

The row shows a monochrome mark in `currentColor` at one size, the short provider name, and `Subscription` or `API key`. When that provider key appears more than once, the kind line adds the email, or the plan when the label is not an email and is not the provider name. A single account does not show a stored label such as "Anthropic backup".

The right side is a status label in a fixed column, so labels of different lengths share one edge and a long label stays on one line. A usage ring sits in a fixed slot beside that label only when a fraction is known, and the label is the percent. An API key or a plan with no reported usage shows the status label and no ring. `needs-sign-in`, `signed-out`, `unusable`, and `plan-sharing-not-granted` show the status and no ring. An error with no usage shows the error. `usage-limit-reached` can still show the ring when a fraction is known.

The `⋯` menu is Sign in again, Sign out, Usage, and Remove. Sign in again is off for an API key and while a sign-in is open. Sign out is off for an API key and when every device is signed out. Usage lists windows with `formatUsageWindow`, or "No usage reported yet." Remove hides an agent-engine row; other accounts use `account.remove`.

### The ChatGPT card (issue #1061)

A ChatGPT subscription is one card, not two rows. Every ChatGPT account (Sign in with ChatGPT, spec 0027) and every Codex sign-in on a device go in it, at the place of the first of them. The card never says OpenAI.

- The head is the ChatGPT mark, "ChatGPT", and "ChatGPT subscription", then the lede "One subscription, used for chats and for Codex Workers."
- Step 1, **Chats**: "Bots chat with ChatGPT models in Maru." Each ChatGPT account is a nested row with the same status, ring, and `⋯` menu as any row; a second account adds its email. Until one account is signed in, the step offers **Sign in with ChatGPT**, which signs an idle account in again or adds one. Its models then appear in Available models, Chat model, and the composer picker, because they come from `model.list`.
- Step 2, **Workers**: "Workers run Codex with this subscription." Each Codex sign-in is a nested row named by its devices. Until one is signed in, the step adds "Optional. Only needed for Codex Workers." and offers **Sign in to Codex**, which runs the Codex CLI sign-in on the device.
- A ready step draws its number in the primary text color. A step with no account says "Not signed in". While a step's sign-in starts, both buttons wait.
- Existing separate ChatGPT accounts and Codex engines keep working; they only move into the card.

The last control is `+ Connect`.

### Available models

Under the providers card, Available models lists the models from `model.list` by manifest name. The model id is a tooltip. Current models are shown. Legacy models stay behind **Older models** until that row is opened. A legacy model selected for a task tier stays visible while the row is collapsed. A model with `isNew` shows a New badge. In the fake desktop audit the list comes from the demo controls, because the page is not talking to a server.

### Chat model

Under Available models, Chat model sets the model and effort ahead of time. The account row is the default for a new chat: its model is saved on the Default task tier, and its effort is saved with `settings.update`. Each bot row sets that bot's primary model and effort (`bot.update`) and keeps the bot's fallbacks. Effort choices come from the model manifest. The composer does not repeat these pickers; it only overrides one conversation.

## Connect

The popover opens under `+ Connect`. Search is at the top, with `--space-3` inside the card and `--space-4` of scroll margin so it does not sit on the section tabs. On a short window the list scrolls with the page, and the last row keeps `--space-6` below it. Groups are Subscription (Claude, ChatGPT, GitHub Copilot, Grok, Kiro, Auggie, and the other subscription engines) and API (Anthropic, OpenAI, Google, xAI, OpenRouter, OpenAI-compatible). `+ Add custom provider` stays visible and asks for a base URL and a key.

Picking a subscription signs in an idle account of that provider, or adds one and starts sign-in. ChatGPT sign-in is the in-app browser flow. There is no separate Codex item: ChatGPT stands for the whole subscription, a search for Codex finds it, and Codex is signed in from step 2 of the card. Picking an API provider asks for the key only, plus a base URL when the provider is OpenAI-compatible or custom. The key is not logged and the field is cleared after submit. There is no label field.

If no Maru Server is connected, the popover says to connect one.

## Sign-in and sign-out

`maru account add` and `maru account signin` take an optional `--label`. When it is omitted, the label is the short provider name. `maru account signin <id>` with no engine and no label still parses as the Claude command. At runtime, a missing account starts ChatGPT with the label "ChatGPT". An existing Claude subscription stays on Claude's page. An existing ChatGPT account uses its stored label. An API key is refused.

Agent engines (Codex, GitHub Copilot, Kiro, Auggie, Grok, Antigravity, Cursor) sign out with `agent.disconnect` and `account.remove` of `engine:<engine>`. The row stays signed out so Sign in again works. Remove hides it until Connect adds it again. The override is in memory for the session.

## Marks

Marks live in `apps/desktop/src/renderer/assistant/marks/vendor/provider/`. `provider-mark-paths.ts` maps a provider id to a file, and `ProviderMark` draws it at 20 by 20. Each file is the service's real mark. The only colour change is the fill: `currentColor`, painted with the `icon/secondary` token, so every row uses the same grey. Claude is the Claude mark. ChatGPT and OpenAI share the OpenAI mark. Codex uses the Codex mark, so a Models row does not repeat the ChatGPT icon. Copilot is the Copilot mark. Antigravity is the Gemini mark. Google keeps the Google mark. An OpenAI-compatible endpoint keeps an original key, because it is not a brand. Sources and licences are in `marks/vendor/NOTICE.md`, `docs/PROVENANCE.md`, and `THIRD_PARTY_NOTICES.md`. The files do not load an image from the network.

## Sidebar

`SubscriptionsRail` is not mounted. The sidebar footer keeps the account chip. Opening Models uses the existing settings section id `account`, labeled Models.
