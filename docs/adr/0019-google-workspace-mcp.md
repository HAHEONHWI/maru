# 0019. Google connectors use Google's Workspace MCP servers

- Status: accepted
- Date: 2026-11-27
- Supersedes: [0018](0018-google-mcp-gateway.md)

## Context

ADR 0018 put Gmail, Calendar, and Drive behind a gateway Maru hosts, because Google had no remote MCP server for a personal account. Google now runs official remote Workspace MCP servers and a Workspace CLI. From 2027-02-01 its Workspace AI Tools Addendum requires an AI agent to use them instead of the REST APIs, and limits how long data fetched from Workspace may be kept (issue #1058).

Google's authorization server offers neither dynamic client registration nor a client metadata document, so Maru cannot sign in with one click without a shared client of its own. A shared client needs app verification, a restricted-scope assessment, and a billed quota shared by every user.

## Decision

1. **The catalog connectors call Google's servers** (`gmailmcp`, `calendarmcp`, and `drivemcp` `.googleapis.com`, path `/mcp/v1self`) with MCP OAuth. Each Google account signs in with the person's own Desktop OAuth client in personal mode, created with "Use this client for an AI-powered agent". Settings and Connect apps guide that setup. Maru ships no Google client.
2. **The gateway is retired.** Its Google routes answer older Maru releases until 2027-02-01 and are refused from then. The Worker keeps serving Maru's client metadata document.
3. **Local agents use `gwscli`.** The briefing and mail-send skills call Google's Workspace CLI. The `stdio` bridge over the REST APIs is removed.
4. **Workspace data is short-lived.** A tool result from a Google connector is removed from the chat after at most 30 days, and at once when the account signs out or is removed.

The design is spec [0046](../specs/0046-google-mcp-gateway.md).

## Consequences

- Connecting a Google account takes a few minutes in the Google Cloud console the first time, per account. It needs no app review.
- Existing gateway connections sign out on the update and need the person's own client.
- Sending mail, deleting events, and sharing files are not available until Maru's MCP client supports form elicitation. Mail stops as a Gmail draft.
- A future Maru Cloud has to choose between one shared project (review, billing) and one project per customer (this setup). Spec 0046 compares them.
