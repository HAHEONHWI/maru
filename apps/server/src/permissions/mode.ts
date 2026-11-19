import type { DatabaseSync } from "node:sqlite";
import { text, textOrNull } from "../db/rows.js";
import { readSettings } from "../settings/settings.js";
import { resolveMode, type ResolvedMode } from "./decide.js";

export function readResolvedMode(db: DatabaseSync, conversationId: string): ResolvedMode {
  const conversation = db
    .prepare("SELECT bot_id, permission_mode FROM conversations WHERE id = ?")
    .get(conversationId);
  const conversationMode = conversation === undefined ? null : modeOrNull(textOrNull(conversation, "permission_mode"));
  const storedBotMode = conversation === undefined ? null : readBotMode(db, text(conversation, "bot_id"));
  return resolveMode({ conversation: conversationMode, bot: storedBotMode, account: readSettings(db).permission });
}

function readBotMode(db: DatabaseSync, botId: string): ResolvedMode | null {
  const row = db.prepare("SELECT permission_mode FROM bots WHERE id = ?").get(botId);
  return row === undefined ? null : modeOrNull(textOrNull(row, "permission_mode"));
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
