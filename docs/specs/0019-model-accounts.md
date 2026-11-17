# 0019. Model accounts (subscriptions and API keys)

- Status: accepted (with first implementation)
- Milestone: M2 / desktop
- Issue: #194
- Related: PRODUCT.md §4 (secrets), spec 0008 (connection settings), spec 0009 (composer model picker), OpenClaw docs (providers, auth credentials, secrets, config RPC)

## Goal

Let a user register several model accounts on the Gateway from Maru Settings — subscription sign-ins where the Gateway supports them, and API keys (including OpenAI-compatible base URLs) — then see status, test connectivity, remove or rotate credentials, and use those accounts from the existing per-chat model picker.

## Problem

Maru only works with whatever model backend the Gateway already has. Users want several subscriptions and API keys, with clear status and without secrets lingering in the desktop app.

## User stories

- In Settings → Account → Model accounts I see every configured provider/account, its health, and which agents use it.
- I add an account by picking a provider, then signing in through the Gateway's subscription flow or pasting an API key (and a base URL for a compatible endpoint). I can test before I keep it.
- Secrets go to the Gateway credential store through Gateway RPCs. After submit they never sit in Maru logs, localStorage, or renderer state. The UI masks them.
- The composer model picker already reads `models.list`; registered accounts make those models available. I can remove or rotate an account.

## Scope

| In                                                                                                                          | Out                                                                                   |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Settings → Account → Model accounts list from `models.authStatus` (+ agent usage from `agents.list`)                               | Personal per-person accounts (`users.listModelAccounts` / `users.selectModelAccount`) |
| Add API key via `models.authSetApiKey`; optional `config.patch` for `models.providers.<id>.baseUrl` on compatible endpoints | Editing the full `models.providers` catalog as a schema form                          |
| Subscription / device-code / CLI login via `models.authLogin` + `wizard.next` / `wizard.cancel`                             | Approving Gateway device pairing from inside Maru                                     |
| Test via `models.probe`; remove via `models.authLogout`; refresh after mutations via `models.authRefresh`                   | Storing provider secrets in Electron `safeStorage` or renderer state                  |
| Availability from granted scopes and advertised methods                                                                     | Forking or patching OpenClaw                                                          |

## Design

### Gateway methods (verified against protocol 2026.11.3)

| Action                            | Method                                                                             | Scope                              |
| --------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------- |
| List auth health                  | `models.authStatus` `{ refresh?, agentId? }`                                       | `operator.read`                    |
| List models (existing picker)     | `models.list` `{ agentId }`                                                        | `operator.read`                    |
| List agents (usage)               | `agents.list`                                                                      | `operator.read`                    |
| Paste API key                     | `models.authSetApiKey` `{ provider, apiKey, agentId? }`                            | `operator.admin`                   |
| Start subscription / plugin login | `models.authLogin` (same params as setup auth start: `sessionId`, `authChoice`, …) | `operator.admin`                   |
| Continue / cancel login wizard    | `wizard.next` / `wizard.cancel`                                                    | `operator.admin`                   |
| Probe                             | `models.probe` `{ provider, profileId?, timeoutMs?, agentId? }`                    | `operator.admin`                   |
| Remove                            | `models.authLogout` `{ provider, profileIds?, credentialType?, agentId? }`         | `operator.admin`                   |
| Refresh catalog after change      | `models.authRefresh` `{ operation: login\|logout\|update, agentId? }`              | `operator.admin`                   |
| Compatible base URL               | `config.get` then `config.patch` with `models.providers.<id>`                      | `operator.read` / `operator.admin` |
| Team secret store (optional path) | `secrets.store.set` / `list` / `delete`                                            | `operator.admin`                   |

API keys use `models.authSetApiKey` so the Gateway writes auth profiles into its SQLite store. Maru does not put keys into `secrets.store` for the common path; that store remains available for SecretRef-backed configs the Gateway already supports.

### Data flow

1. Main process owns the live assistant Gateway bridge (same as memory and controls).
2. Renderer calls typed IPC (`model-accounts:*`). Main validates inputs, calls Gateway methods, and returns redacted DTOs only (no secret values).
3. Add API key: renderer sends the key once over IPC → main → `models.authSetApiKey` → optional `models.probe` → `models.authRefresh`. The key string is dropped after the request; logs redact known secret patterns.
4. Subscription login: main starts `models.authLogin`, returns wizard steps. For `externalUrl` / device-code steps the UI opens the system browser or shows the code, then answers through `wizard.next`. Sensitive step answers are write-only like Connection tokens.
5. The composer model picker is unchanged: it still uses `models.list`. Healthy accounts make models available; missing auth surfaces as `unavailableReason: missing-auth` (spec 0009).

### UI

Settings → **Account** → Model accounts (DESIGN.md; renamed in spec 0018 phase 4). Account rows show provider, profile id (masked label), health tone, agents that select that provider's models, Test, Remove, and Sign in again when the Gateway offers login options. Add account is a stacked form: provider, method (API key vs Gateway login option), optional base URL, write-only key field, Test, Save.

### IPC

| Channel                       | Direction       | Payload                                                                     |
| ----------------------------- | --------------- | --------------------------------------------------------------------------- |
| `model-accounts:list`         | renderer → main | optional `{ agentId? }` → `ModelAccountsView` or error                      |
| `model-accounts:set-api-key`  | renderer → main | `{ provider, apiKey, baseUrl?, agentId?, probe? }` → result (no key echoed) |
| `model-accounts:probe`        | renderer → main | `{ provider, profileId?, agentId? }` → probe summary                        |
| `model-accounts:remove`       | renderer → main | `{ provider, profileIds?, agentId? }` → result                              |
| `model-accounts:login-start`  | renderer → main | `{ authChoice, agentId? }` → wizard state                                   |
| `model-accounts:login-next`   | renderer → main | `{ sessionId, stepId, value? }` → wizard state                              |
| `model-accounts:login-cancel` | renderer → main | `{ sessionId }` → void                                                      |

## Security and approvals

- Secrets never return from main to renderer after submit.
- Mutations need `operator.admin`. Without it the section explains the missing scope (same pattern as memory writes).
- Main validates provider ids, profile ids, and wizard session ids before calling the Gateway.
- Maru never logs raw API keys; main log redaction already strips known secret patterns.

## Gateway gaps

Documented for the PR and tracked here:

1. **Personal accounts.** `users.listModelAccounts` / `users.selectModelAccount` require a verified OpenClaw person identity. Maru connects as an operator UI device and does not yet sign in as a person, so personal Profile → Saved accounts is out of this milestone.
2. **Full provider catalog editor.** Adding an arbitrary new `models.providers` entry with every schema field needs a richer `config.schema.lookup` UI. This ship supports optional `baseUrl` on known / typed provider ids via `config.patch` alongside `models.authSetApiKey`.
3. **Host-bound OAuth callbacks.** Some provider flows bind a localhost callback on the Gateway host. Maru can open the authorize URL and continue the wizard, but the callback still lands on the Gateway machine.

## Test plan

- Unit: parsers for `models.authStatus` / probe / logout results; validators for set-api-key and login answers; access helper for scopes/methods; service against a mocked Gateway (list, set key, probe, remove, login wizard steps, missing method/scope); Settings section UI with a fake API (list, add key without retaining the value, remove).
- No live Gateway required for CI.

## Open questions

- Whether later milestones should add OpenClaw person sign-in so personal model accounts work on a shared Gateway.
- Whether a schema-driven provider editor should live in Maru or stay in the OpenClaw Control UI.
