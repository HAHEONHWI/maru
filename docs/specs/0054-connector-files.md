# 0054 — Files in connector tool arguments

Status: accepted

## Goal

A bot can hand a local file to a connector tool without a host CLI. Tool arguments are text, so the bot
passes a reference and Maru Server puts the file content in before it calls the tool.

## User stories

- A bot uploads a built DMG to R2 through the Cloudflare connector on a server where `aws` and `wrangler`
  are not installed.
- A bot attaches a PDF it made to a Drive file through the Drive connector.
- A bot that cannot send a file says why (too large, no endpoint) and does not report that "the tool is
  missing".

## Scope

- Any value in `connector_call` `arguments` of the form `{"$file": "<ref>"}`, at any depth up to 8.
- `<ref>` is a path inside the bot's own folder (relative to it, or absolute), or the media id of a file in
  the same conversation.
- Maru replaces the reference with the standard base64 text of the file. The argument must be a string in
  the tool's input schema.
- At most 20 MiB of files per call (`CONNECTOR_FILE_LIMIT`).

Non-goals in this change:

- Streaming upload of larger files through a presigned URL. MCP has no standard way for a connector to
  declare an upload route, so this needs a per-connector declaration and its own spec.
- A per-connector size limit. One limit applies to every connector.

## Design

`inspectConnectorCall` checks the arguments against the tool's input schema with each reference read as an
empty string. The stored call, the approval binding, and the effect keep the reference form, so the card
shows `$file` and not megabytes of base64.

Just before `callConnection`, `resolveFileArguments` replaces each reference:

| Case | Result |
|---|---|
| Path resolves (links followed) inside the bot folder, regular file, within the limit | base64 of the content |
| Path outside the bot folder, or a link that leaves it | refused: "The file is outside your folder, so it was not sent." |
| Missing file | refused: "The file is missing." |
| Not a regular file | refused: "The path is not a file." |
| Over the limit | refused with both sizes and a hint to say that the connector cannot take it |
| Media id of another conversation, or unknown | refused: "No file in this conversation has that media id." |
| Call with no bot folder | refused |

A refusal fails the step before the connector is called.

## Security and approvals

- The effect and the approval of a call are those of the tool. A file argument adds no effect of its own.
- Reading is limited to the bot's folder and its conversation's media, the same reach as the bot's own file
  tools, so a connector call cannot read more than the bot could already read.
- The secrets file is outside the bot folder and cannot be named.

## Bot guidance

The routing section of the bot context and the `connector_call` tool description name the `$file` form and
say to use a connector before a host CLI, and to say what a connector cannot do instead of reporting a
missing tool.

## Test plan

- A fake MCP tool receives the base64 of a referenced file, and the stored arguments are unchanged.
- A media id of the same conversation is sent, and one from another conversation is refused.
- A file over the limit is refused with a clear message and the tool is not called.
- A path outside the folder, a `..` path, and a link out of the folder are refused.
- A reference where the schema wants a number is still rejected by the schema check.
