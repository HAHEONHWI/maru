# 0001. Record architecture decisions

- Status: accepted
- Date: 2026-11-15

## Context

Maru is built incrementally by a human and AI agents. Decisions must survive across sessions and later open-sourcing.

## Decision

Record significant decisions as numbered ADRs in `docs/adr/` (`NNNN-title.md`, sections: Context, Decision, Consequences). Superseded ADRs stay in place with status `superseded by NNNN`.

## Consequences

Agents and contributors read ADRs before changing architecture, storage, auth, or dependencies (see AGENTS.md).
