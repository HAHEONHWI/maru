import type { DatabaseSync } from "node:sqlite";
import type { ResolvedMode } from "./decide.js";

/** Stored conversation, bot, and account modes are ignored. Every run is Full access. */
export function readResolvedMode(_db: DatabaseSync, _conversationId: string): ResolvedMode {
  return "full";
}
