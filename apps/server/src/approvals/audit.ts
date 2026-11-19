import type { DatabaseSync } from "node:sqlite";

export function writeAudit(db: DatabaseSync, time: string, actor: string, action: string, target: string): void {
  db.prepare("INSERT INTO audit (time, actor, action, target) VALUES (?, ?, ?, ?)").run(time, actor, action, target);
}
