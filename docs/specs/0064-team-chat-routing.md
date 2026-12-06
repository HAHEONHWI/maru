# 0064. Team chat routing: answer, work, or read, by context

- Status: accepted
- Issue: #1487
- Related: specs [0018](0018-bot-first-conversations.md) (team chat), [0027](0027-maru-server.md) §2.3, [0055](0055-bot-soul-and-handoff.md) (SOUL scope), [0053](0053-secret-card.md) (secret card), [0048](0048-joint-update.md) (features), [ADR 0033](../adr/0033-typesafe-sdk-for-team-routing.md)

## Goal

A team post reaches the bots the conversation points to, without the person tagging the bot they are already talking to. A bot can also get a post only to know about it, without answering. Team chat keeps working with no TypeSafe key.

## What changes

Before this spec a team post reached bots by fixed rules (spec 0027 §2.3). A post that named no member went to the leader. A post that named members went to each of them, and each answered. A reply to a member's message went to that member too. None of this read the thread, so a follow-up to the bot the person was talking to went to the leader when the person forgot the name.

Now a router picks a role for each member, per post:

| Role | What the member does |
| --- | --- |
| **answer** | Replies in the thread. Usually one bot. |
| **work** | Starts or continues a task from the post. Reports only when done or blocked. |
| **read** | Gets the post as context in its seat, with no turn. It sees the post in its next turn. Only when the post clearly cuts into its work in progress does it get a turn now, which ends with no reply unless it finds a conflict or a blocker. |
| **skip** | Does not get the post. A member with no role is skipped. |

## Scope

| In | Out |
| --- | --- |
| The four roles, decided per post on the server | Routing inside a direct (`main`) chat; that stays the hand-off of spec 0055 |
| Jev (TypeSafe System One) as the first router when a key is set | A shared Maru key for Jev |
| The leader bot as router when Jev is missing, unsure, or fails | A switch that turns routing off |
| Today's rules when both routers fail | Tuning thresholds from logged corrections |
| A routing row, read receipts, and "Let X answer instead" in the thread | A per-team "Route with Jev" switch and a Settings row for the key (follow-ups) |

## Design

### Inputs

The router reads, per post:

- the post text, clipped to 2,000 characters;
- the last 12 messages of the team thread (the team conversation and every seat, in time order), each clipped to 300 characters and labelled with its author (`person` or the bot's name);
- the members named in the post (spec 0027 §2.3 name rules);
- the author of the quoted message, when the post replies to a member's message;
- each member's id, name, and SOUL scope excerpt (spec 0055: Role, In scope, Ongoing work, Out of scope, in that order), clipped to 600 characters. Ongoing work is what lets the router tell whose work a post touches.

### Backends, in order

1. **Jev, when a TypeSafe key is set.** One `systemOne` call (SDK `@typesafe-ai/sdk`) with the inputs as `state` and these questions:
   - `answerer`: a `choice` over the members (keys `m0`…`m5`, each described by the bot's name) plus `none`. The question says that a follow-up goes to the member the person has been talking to, a post about one member's area goes to that member, and small talk, greetings, and general questions go to the leader;
   - for each member `i`: `read_i`, a `noul` "Does the latest post change, contradict, or block a task <bot> is working on right now?", and `work_i`, a `noul` "Does this post give <bot> a task to do?".

   The answerer is the chosen member when its probability is at least **0.6**. Below that, or when the call fails or takes longer than **3 s**, Jev is unsure and the next backend runs. A post that names members is never unsure: the named members answer, and Jev's pick is added only when it is sure. `none` with probability at least 0.6 means no member answers. A member is a worker when `work_i` is at least **0.7**. Else it is a reader when `read_i` is at least **0.45**, and the reader gets a turn when `read_i` is at least **0.7**. Readers are ranked by `read_i`, highest first. The client retries nothing (`maxRetries: 0`).

   The wording and the thresholds come from the labelled test set (`apps/server/src/conversations/team-route-eval`, `npm run eval:team-route`). The first wording, "Should <bot> read this post as context?", scored every member 0.5 to 0.9 on every post, small talk too.
2. **The leader as router.** One request to the leader bot's first usable model (its model chain, as a turn would use it) with the same inputs and one tool, `team_route { answer, work, read, alert }`: `answer` is a member id or null, `work`, `read`, and `alert` are lists of member ids. `read` lists members whose own ongoing work the post changes, most affected first. `alert` lists the readers whose work in progress the post contradicts or blocks; they get a turn. The prompt gives the leader the same rules as Jev's questions: small talk has no reader and no worker, and most posts have no reader. Only a call of that tool counts; free text, an unknown id, or no answer within **8 s** is a failure. The request writes no row and starts no turn.
3. **Today's rules.** The quoted member's author and every named member answer, the quoted author first. With neither, the leader answers.

After a router answers, the server applies fixed rules in this order:

- every named member gets at least **answer**;
- a member has one role: answer beats work, work beats read;
- at most **3** workers, in roster order (leader first), and at most **2** readers, in the router's order;
- a decision in which no member answers or works counts as a failure, and the next backend runs.

These rules are the same for Jev and for the leader.

The decision is `{ backend, roles: [{ bot, role }] }`. `backend` is `jev`, `leader`, or `rules`.

### Where each member acts

The storage keeps the two shapes of spec 0018:

- **Leader in the team conversation.** When the leader's role is answer, the post does not name the leader, and the post does not reply to a member's message, the post is stored in the team conversation as an unaddressed post is today, with one leader turn there.
- **Seats.** Every other member with a role, and the leader in any other case, gets the post in its seat of the team, as a named post does today: a user row with the team tag and a turn. A reader with no turn gets only the row: it carries the team tag in its own data, starts nothing, and costs no model request. The quoted text and `replyTo` follow spec 0018. The team post is then stored once in the team conversation with no turn.

A post can use both: the leader answers in the team conversation while members read or work in their seats.

The turn's team tag carries the role: `team = { conversation, post, role }`. `role` is optional on the wire. A missing role means answer, so older rows read as before.

### What a role does in a turn

- **answer** runs as today.
- **read**, with no turn: the row is part of the seat's history, so the bot's next turn there reads it. In the turn's context a read row starts with a line that says the post was shared for context and another member answers it.
- **read**, with a turn: the system text says the post is shared for context only, that the bot must not answer in place of the answerer, and that it ends with no text unless it finds a conflict or a blocker, starting that reply with `[conflict]` or `[blocker]`. A final answer that does not start with one of them writes no chat row; the text is kept in `turns.answer`.
- **work**: the system text says to start or continue the task the post asks of this bot and to post one short report when the work is done or blocked, not a chat answer. A final answer that is only an acknowledgement ("OK", "Noted") writes no chat row, as for a Worker turn.

### Sending

`conversation.send` on a team waits for the router before it stores the post, so the stored post and its turns are those of the decision. Posts to one team are routed one after another in the order they arrive, so a fast decision never overtakes a slow one. A repeated send with the same id while the post is being routed waits for that decision and returns the same result. The person's own app shows the post as sending until then. The method's result is unchanged: `turn` is the leader's turn in the team conversation, or the first seat turn.

### What the post carries

The team post (the user row in the team conversation) carries the decision as `teamRoute`:

```text
teamRoute: {
  backend: "jev" | "leader" | "rules",
  roles: [{ bot, role: "answer" | "work" | "read" }],
  done: [bot],                       // members whose turn on this post finished
  corrections?: [{ bot, at }]        // "Let X answer instead", newest last
}
```

`done` gains a member when its turn for this post ends with state `done`, and the post sends a `message` event. A reader with no turn joins `done` when its next turn in that seat ends with state `done`, if the turn started after the post arrived. The field is optional; an older app ignores it.

### What the person sees

- **Routing row.** One muted line under the post: "Ada answers · Lead reads · Scout works", answerers first, then workers, then readers. The tooltip names the backend: "Routed by Jev", "Routed by the leader", or "Routed by the team's rules". Seats have no view of their own (the team thread is their merged view), so names are not links.
- **Read receipts.** After the routing row, small overlapping avatars of the members in `done`, in that order, with the tooltip "Read by Ada, Lead". They use the avatar stack of issue #1490 at `size="xs"`.
- **Correction.** The routing row ends with "Let another bot answer", a menu of the members that do not answer ("Let Scout answer instead"). Choosing one calls `team.reroute { post, bot, key }` (`maru team reroute <post> <bot>`): the member gets an answer delivery in its seat, members that answered become readers (their running turns go on), and `corrections` records the choice. A member that already answers is a no-op. `team.reroute` is a new method, so the menu shows only when `useServerFeature("team.reroute")` is true.

### The TypeSafe key

The key is stored like a web search key (ADR 0031): the secret card target `account:typesafe/<id>` (`maru ask --secret … --to account:typesafe/<id>`) seals it in the secret store under `typesafe`. The id is ignored. The server reads it for each post and sends it only to TypeSafe.

## Security and privacy

With a key, each team post, the clipped thread, and member scopes go to TypeSafe. Without a key nothing leaves the person's model accounts. The key is never logged or returned.

## Test plan

- With a faked Jev client: a post with no names after a thread with a member, a post naming one bot after a thread with another, and a reply to a member's message each route as the thread points.
- Without Jev: the same three cases through a faked leader `team_route` result give the same roles.
- Both routers failing gives today's rules.
- A reader gets a row and no turn, and its next turn reads the row and marks the post read. A reader's turn, when one runs, ends silently unless flagged; a worker's acknowledgement writes no row.
- The rules cap readers at two and treat a decision with only readers as a failure, for both routers.
- With a TypeSafe key in `TYPESAFE_API_KEY`, `npm run eval:team-route` runs the labelled set through Jev and prints answer accuracy, read and work precision and recall, readers and model turns per post, and latency.
- `done` and `team.reroute` change the post; the routing row and receipts render in the fake app (`npm run ui:audit`).

## Open questions

1. Whether the thresholds hold up outside the test set. It has few posts that touch another member's work, so the read thresholds rest on about ten positive examples. Corrections are recorded on the post so they can be tuned later.
