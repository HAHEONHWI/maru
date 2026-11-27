import type { DatabaseSync } from "node:sqlite";
import type { ResolvedMode } from "./decide.js";

export function readResolvedMode(_db: DatabaseSync, _conversationId: string): ResolvedMode {
  return "full";
}
