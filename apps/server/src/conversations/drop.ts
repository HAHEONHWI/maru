import type { DatabaseSync } from "node:sqlite";

export function dropConversation(db: DatabaseSync, id: string): void {
  db.prepare("UPDATE messages SET replaced_by = NULL WHERE conversation_id = ?").run(id);
  db.prepare(
    "UPDATE messages SET replaced_by = NULL WHERE replaced_by IN (SELECT id FROM messages WHERE conversation_id = ?)",
  ).run(id);
  db.prepare("DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE conversation_id = ?)").run(id);
  db.prepare("DELETE FROM skill_evidence WHERE conversation_id = ?").run(id);
  db.prepare("DELETE FROM messages WHERE conversation_id = ?").run(id);
  db.prepare("DELETE FROM turns WHERE conversation_id = ?").run(id);
  db.prepare("DELETE FROM approvals WHERE conversation_id = ?").run(id);
  db.prepare("DELETE FROM wakes WHERE conversation_id = ?").run(id);
  db.prepare("UPDATE media SET conversation_id = NULL WHERE conversation_id = ?").run(id);
  db.prepare("DELETE FROM team_members WHERE conversation_id = ?").run(id);
  db.prepare("DELETE FROM conversations WHERE id = ?").run(id);
}
