import type { DatabaseSync } from "node:sqlite";
import { text } from "../db/rows.js";
import { hookPrompt } from "./event.js";

export function hookTurnPrompt(db: DatabaseSync, turnId: string, prompt: string | null): string | null {
  if (prompt === null || prompt.length === 0) return prompt;
  const row = db
    .prepare(
      `SELECT r.event_text AS event_text, h.name AS name, h.kind AS kind
       FROM hook_runs r JOIN hooks h ON h.id = r.hook_id
       WHERE r.turn_id = ?`,
    )
    .get(turnId);
  if (row === undefined) return prompt;
  const eventText = text(row, "event_text");
  if (eventText.length === 0) return prompt;
  return hookPrompt({ instruction: prompt, name: text(row, "name"), kind: text(row, "kind"), eventText });
}

export function hookNameOf(db: DatabaseSync, hookId: string): string | null {
  const row = db.prepare("SELECT name FROM hooks WHERE id = ?").get(hookId);
  return row === undefined ? null : text(row, "name");
}
