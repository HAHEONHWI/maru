import type { DatabaseSync } from "node:sqlite";
import type { TurnUsage } from "@chaeyn/maru-protocol";
import { int } from "../db/rows.js";
import type { Usage } from "../providers/types.js";

export type UsageReport = {
  readonly turn: string;
  readonly account: string;
  readonly model: string;
  readonly wire: string;
  readonly usage: Usage;
  readonly at: string;
};

export function recordTurnUsage(db: DatabaseSync, report: UsageReport): void {
  const { usage } = report;
  db.prepare(
    `INSERT INTO turn_usage (turn_id, seq, account_id, model, wire, input, cache_read, cache_write, output, created_at)
     SELECT id, (SELECT coalesce(max(seq), 0) + 1 FROM turn_usage WHERE turn_id = turns.id), ?, ?, ?, ?, ?, ?, ?, ?
     FROM turns WHERE id = ?`,
  ).run(
    report.account,
    report.model,
    report.wire,
    whole(usage.input),
    usage.cacheRead === null ? null : whole(usage.cacheRead),
    usage.cacheWrite === null ? null : whole(usage.cacheWrite),
    whole(usage.output),
    report.at,
    report.turn,
  );
}

function whole(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

export function readTurnUsage(db: DatabaseSync, turnId: string): TurnUsage | null {
  const row = db
    .prepare(
      `SELECT count(*) AS reports, sum(input) AS input, sum(cache_read) AS cache_read, sum(cache_write) AS cache_write, sum(output) AS output
       FROM turn_usage WHERE turn_id = ?`,
    )
    .get(turnId);
  if (row === undefined || int(row, "reports") === 0) return null;
  return {
    input: int(row, "input"),
    cacheRead: row["cache_read"] === null ? null : int(row, "cache_read"),
    cacheWrite: row["cache_write"] === null ? null : int(row, "cache_write"),
    output: int(row, "output"),
    reports: int(row, "reports"),
  };
}
