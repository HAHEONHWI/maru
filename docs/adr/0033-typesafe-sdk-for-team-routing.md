# 0033. Team posts are routed with the TypeSafe SDK when a key is set

- Status: accepted
- Date: 2026-12-06
- Issue: #1487
- Related: spec [0064](../specs/0064-team-chat-routing.md), [ADR 0031](0031-web-search-keys.md)

## Context

A team post needs a cheap, fast decision about who answers, works, or reads (spec 0064). A model turn can make it, but it costs a full request per post. TypeSafe System One (Jev) answers typed questions (`choice`, `noul`) with probabilities, so code can set the thresholds and fall back when it is unsure.

## Decision

1. **The server depends on `@typesafe-ai/sdk`.** It is MIT licensed, has no runtime dependencies, and runs on Node 22 or newer. The server calls `systemOne` and nothing else.
2. **Jev is optional.** With no key the leader routes, and with no answer from either, today's rules route. No team feature needs the key.
3. **The key is the person's own**, stored like a web search key: the secret card target `account:typesafe/<id>` seals it under `typesafe`. It does not join model accounts, so `account.list` and older apps do not change.
4. **No retries.** The client is built per post with the stored key, the server's `fetch`, a 3 s timeout, and `maxRetries: 0`, so a slow service falls through to the leader instead of holding the post.

## Consequences

- One more dependency in the server package.
- Posts and clipped thread text go to TypeSafe when a key is set (spec 0064, Security and privacy).
- Tests use a faked client; no test reaches the network.
