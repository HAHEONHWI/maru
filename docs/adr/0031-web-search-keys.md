# 0031. Web search runs on each person's own key, kept apart from model accounts

- Status: accepted
- Date: 2026-12-06
- Issue: #1443
- Related: spec [0060](../specs/0060-web-search.md), spec [0053](../specs/0053-secret-card.md), [ADR 0022](0022-sealed-env-settings.md)

## Context

Bots need a web search tool. Every usable search API costs money past a free amount, and the free amounts are per account. Maru could ship one key and pay for every search, or each person could bring their own.

A search key looks like a model API key, and the secret card already stores keys at `account:<provider>/<id>`. But a model account carries a model list, a status, sign-in, and usage windows, and every client parses `account.list` with a closed list of providers. A search provider in that list would break apps built before it and show up as a model source.

## Decision

1. **Each person brings their own key.** Maru ships no shared key and pays for no searches. With no provider set up, the tool says so and the bot offers the secret card.
2. **Search providers are their own store.** A table `web_search_providers` holds the provider, its place in the try order, a SearXNG URL, the Google account it borrows, and the last four characters of a key. The key or token itself is one entry of the sealed secret store under `websearch:<provider>`, read by the server for each call and sent only in a request header to that provider. A table `web_search_usage` counts answered searches per provider per day.
3. **Google borrows a model account.** The Gemini API key a person already added in Models answers Google searches, so Google has no key of its own here.
4. **The card keeps its target form.** `account:exa/<id>` and the like store a search key, so a bot uses the card it already knows and an older app still reads the card. The id is ignored.

## Consequences

- Searches cost the person nothing until their own provider's free amount runs out, and Maru warns before that from its own counts, which can drift from the provider's.
- A person can have one key per provider, not several.
- Migration 58 adds both tables. `websearch.*` methods are new features under spec 0048, so an older server shows the update notice instead of a raw error.
