import type { DatabaseSync } from "node:sqlite";
import { text, textOrNull } from "../db/rows.js";
import { resolveMode, type ResolvedMode } from "./decide.js";

/**
 * Conversation mode, then the bot's mode, then the `settings` row `permission`
 * (a JSON string of one mode). Anything else is ignored. No row means guarded.
 * Task 1.15 owns `settings.get`. This reader only looks at that one key.
 */
export function readResolvedMode(db: DatabaseSync, conversationId: string): ResolvedMode {
  const conversation = db
    .prepare("SELECT bot_id, permission_mode FROM conversations WHERE id = ?")
    .get(conversationId);
  const conversationMode = conversation === undefined ? null : modeOrNull(textOrNull(conversation, "permission_mode"));
  const storedBotMode = conversation === undefined ? null : readBotMode(db, text(conversation, "bot_id"));
  return resolveMode({ conversation: conversationMode, bot: storedBotMode, account: accountMode(db) });
}

function readBotMode(db: DatabaseSync, botId: string): ResolvedMode | null {
  const row = db.prepare("SELECT permission_mode FROM bots WHERE id = ?").get(botId);
  return row === undefined ? null : modeOrNull(textOrNull(row, "permission_mode"));
}

function accountMode(db: DatabaseSync): ResolvedMode | null {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get("permission");
  if (row === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text(row, "value")) as unknown;
  } catch {
    return null;
  }
  return typeof parsed === "string" ? modeOrNull(parsed) : null;
}

function modeOrNull(value: string | null): ResolvedMode | null {
  switch (value) {
    case "read-only":
    case "guarded":
    case "workspace":
    case "full":
      return value;
    default:
      return null;
  }
}
