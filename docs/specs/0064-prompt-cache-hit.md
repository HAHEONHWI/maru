# 0064. Prompt cache hit of a bot turn

- Status: accepted
- Issue: #1498
- Related: specs [0027](0027-maru-server.md)·[0062](0062-long-term-memory.md)·[0063](0063-token-use.md), report [2026-12-tokens](../perf/2026-12-tokens.md)

## Goal

From the second model request of a conversation on, 99% of the input tokens of a bot turn are read from the provider's prompt cache. The measure is cache read tokens / input tokens, summed over every request after the first. No bot feature is removed and answers do not get worse.

## What limits the number

A request can read from the cache only the tokens that an earlier request already sent in the same order. The bot's last reply, the person's new message, and a tool result that was just fetched are new, so no design can read them from the cache.

The ceiling of a request is therefore 1 − (new tokens / input tokens). The report gives the ceiling next to the hit. A hit below the ceiling is a loss the server causes. A ceiling below 99% is a property of the conversation: `long` adds about 170 new tokens to requests of about 9,000, so its ceiling is about 98%.

This spec removes the losses the server causes:

| Loss | Where | Size on `origin/main` at `7d85eb5a` |
| --- | --- | --- |
| The history is one text block, rewritten every turn. | Claude Agent SDK | `long` hits 67.2%, against 95.7% on the chat completions wire. |
| A tool result is sent in full during its turn and in a short form after. The prefix changes once per turn that used a tool. | chat completions, Claude Agent SDK | `tools` hits 73.1% on the chat completions wire. |
| Nothing records what the provider counted. | all | The bench cannot be checked against a real run. |

## Scope

| In | Out |
| --- | --- |
| The hit from the second request on, and the ceiling, in `npm run bench:tokens` | A provider's tokenizer or a paid API call in the bench |
| Scenarios of 20 turns or more | Changing what a tool returns in the turn that runs it |
| The Claude subscription path (a live Claude Code session) in the bench | Changing how a live session is kept (spec 0027) |
| One Claude Agent SDK session per conversation | A new screen for token use |
| Tool results of earlier turns stay in the form that was first sent while the cache is warm | A longer cache lifetime (the 1 hour cache) |
| A shorter commands text, with the rare commands read from `skill:maru` | Removing a command |
| Input, cache read, cache write, and output of every provider report, stored per turn | Cost in money for accounts that do not report it |

## Design

### Measuring

`npm run bench:tokens` gains:

- **Hit from the second request on.** Sum of cache reads / sum of input, without the first request of the conversation. The first request has nothing to read, so with it an 8-turn chat cannot pass 88%.
- **Ceiling.** For each request, the tokens that the previous request already began with, divided by its input. Summed the same way.
- **Scenarios of 20 turns or more**: `chat-24` (24 short turns), `tools-24` (24 turns, 8 with tool calls, two reactions), `memory-20` (20 short turns with recall notes). `long` already has 30 turns. The 4 scenarios of spec 0063 stay, so the earlier tables remain comparable.
- **The Claude subscription wire.** The daemon runs the real Claude Code adapter (`providers/agent/pool.ts`) with the engine's API address set to the fake model. The account is a Claude subscription account in every way the server can see. The only difference from a real sign-in is the credential header, which is not part of the cached prefix.
- **What the provider reported.** The fake model answers with the usage fields of its wire, filled from its own cache model. The bench reads the stored per-turn records (below) and prints them next to its own count. The two must agree. On a real run the same records hold the provider's real counts.
- **Engine session files.** After each scenario, the bench looks for Claude Code session files anywhere in its temporary home folder. It counts those that the scenario kept in an account's engine folder in the data folder, and fails when one is anywhere else.

### Per-turn usage records

A `usage` event of a provider carries `input`, `output`, `cacheRead`, and `cacheWrite`.

- `input` is every input token of the request: uncached, cache read, and cache write. Each wire converts to this meaning at its boundary. The Anthropic wires add the three counts. The OpenAI wires already report the total.
- `cacheRead` and `cacheWrite` are `null` when the provider did not report them. Zero means the provider reported zero.
- The loop stores one row per report in a `turn_usage` table: turn, account, model, wire, the four counts, and the time. The Claude Agent SDK and a live Claude session report once per turn, with the sum over the requests of the turn. The HTTP wires report once per request.
- `conversation.read` returns the sum per turn. No screen shows it yet.

Only counts are stored.

### One Claude Agent SDK session per conversation

A turn resumes the SDK session of its conversation (`resume`, with `persistSession` on) and sends only the new messages. The engine then sends the earlier requests again byte for byte, with the tool calls and results in their own blocks, so the whole history is read from the cache.

A prototype measured 3 variants on the bench, one run of each scenario repeated twice with equal counts. Cells are the hit from the second request on, then billed input.

| Variant | chat | tools | long | memory |
| --- | --- | --- | --- | --- |
| Today: the history as one text block | 95.4%, 15,176 | 62.2%, 82,880 | 68.8%, 129,261 | 94.9%, 16,677 |
| One content block per message, or per turn | 95.4%, 15,170 | 62.2%, 82,866 | 68.8%, 129,326 | 94.9%, 16,677 |
| A resumed session | 99.7%, 12,895 | 90.5%, 67,167 | 98.1%, 40,409 | 99.5%, 14,790 |

Blocks gain nothing. The engine puts its environment message, which carries the cache mark, after the first user message. That message moves every turn when the history is inside the first user message, so no cache entry ends at the history. A resumed session reaches the ceiling in every scenario. A process kept alive per conversation would reach the same ceiling with a pool to manage, so it is not built.

Rules:

- The server keeps in memory, per conversation and bot, the session id, a digest of each message it sent, the account, the folder, the model, a digest of the system prompt, the cost total the engine last reported, and the time of the last request. A turn whose history extends what was sent resumes the session with the new messages only.
- Any other turn starts a new session from the stored history: an edit, a deletion, compaction, another account, folder, model, or system prompt, a restart of the daemon, or a session file that is gone. The engine records a session's system prompt and sends that record again on resume, so a resumed session would keep an old prompt after the facts or the SOUL change. When the engine reports that the session does not exist, `streamSdk` starts a new session in the same call, with no failed attempt.
- A turn takes its session out of the registry while it runs and puts it back only when it ends with an answer. Two turns of one conversation that overlap, such as a routine run beside a person's turn, never share a session: the second starts its own, and the one that ends last is kept. A failed or stopped turn, or one in which the engine compacted the session itself, leaves no session behind.
- The engine reports the cost of a resumed session as a running total over the whole session, so the spend of a turn is the difference to the total the session reported before.
- A session is resumed only within 5 minutes of its last request. After that the provider's cache has expired, and a new session from the stored history sends less, because earlier tool results take the short form (below).
- A resumed session holds earlier tool results in full, as a live Claude session does. This is the same form that the rule below sends on the other wires while the cache is warm.
- A turn with no conversation (a one-off call) keeps no session, as today.
- Session files are in the account's engine folder inside the data folder (`engines/claude-sdk-home/<account>/projects/`). The server deletes a session's file when it starts a new session for that conversation, when the session is dropped, when the conversation is closed or deleted, when the next SDK turn finds the session idle for over 5 minutes, and when the daemon starts. Workers keep their own sessions in the same folder, so the server gives each session it starts an id that ends in a fixed group of digits, and the cleanup at daemon start deletes only those.

### Tool results of earlier turns

Spec 0063 shortens a result over 4,000 characters once its turn has ended. The change of form misses the cache for everything after the result.

The new rule: a result keeps the form in which it was first sent while the cache can still hold it. It takes the short form only after a cold start, when nothing is cached anyway.

- A **cold start** is a turn whose first message was created more than 5 minutes after the message before it. 5 minutes is the cache lifetime of the providers and the idle limit of a live Claude session (`LIVE_IDLE_MS`).
- A result of an earlier turn is sent short when a cold start lies between its turn and the running turn. Otherwise it is sent in full.
- The rule reads only stored rows and their times, so a row is sent the same way on every later turn until the next cold start. The short form is final: it is under the limit and never changes again.
- The compaction count uses the same rule, so it counts what is sent.
- The running turn still gets every result in full.

The cost: in a chat with no 5-minute pause, earlier results stay in full, so requests are larger than under spec 0063. They are read from the cache at one tenth of the price, and compaction still folds them. The report gives billed input under both rules.

Rejected: shortening a result when it is first sent. The model would get 3,800 characters of a file it just asked to read and would need more calls to answer.

### Commands text

The commands text (`MARU_COMMANDS_TEXT`, 1,994 tokens) stays one fixed block of the system prompt, so it is read from the cache. It gets shorter:

- Rules that the bot must follow without being asked stay in full: the opening progress note, `maru send` and its `--progress` and `--quiet` forms, `maru ask --option`, the SOUL and facts upkeep, and the approval rule.
- Every other command keeps one line that says when to use it and that `skill:maru` has the syntax. The details that leave the text are already in `skills/maru/SKILL.md`. A detail that is not there yet moves there.
- A test lists every command family and fails when the short text stops naming one, or when `skill:maru` stops describing one.

The quick chat text (`QUICK_COMMANDS_TEXT`) does not change.

### Prompt suggestions of a live Claude session

After each turn, a live Claude session asks the model for a guess of the person's next message, which the adapter publishes for clients that show it. Maru shows none, so the request is input the account pays for with no use. In the baseline it made 109 requests with 1,524,578 input tokens over the 7 scenarios, beside the turns. The session option `promptSuggestions: false` turns it off. `claude-agent-acp` 0.108.1 documents it as the client's switch: the adapter sets the option to `true` before it applies the client's options.

## Security & approvals

`turn_usage` holds counts only. A Claude Agent SDK session file holds conversation text that the database already holds, in the same data folder with the same file modes, and is deleted with the session. The bench uses a temporary folder and a fake key, and refuses a folder inside the user's data folder. No approval path changes.

## Test plan

- Unit: the cold start rule (a result is full before a 5-minute gap and short after, and stays short); the compaction count follows it. Each wire's usage conversion, including a provider that reports no cache counts. `turn_usage` rows and the per-turn sum in `conversation.read`. The SDK session: a second turn sends only new messages, and an edited history, an idle session, and a forgotten session start again. The commands text names every command family. A live Claude session is opened with prompt suggestions off.
- `npm run bench:tokens`, median of 3 runs, before and after, every wire and scenario, in the report, the issue, and the pull requests. The stored counts equal the bench's counts.
- `npm run check`.

## Open questions

1. A resumed session sends thinking blocks of earlier turns again. The fake model writes none, so their effect on the hit is not measured.
2. Should a result take the short form after a fixed number of warm turns as well? It would lower billed input in long tool sessions and lower the hit once.
3. Should the per-turn counts appear in the app?
