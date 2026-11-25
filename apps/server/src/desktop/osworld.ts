import type { TaskRecord } from "./session.js";

/** Public task ids only. Nothing in this list was run in this environment. */
export const OSWORLD_SUBSET = ["libreoffice_writer_save", "file_manager_open", "chromium_navigate"] as const;

export type TaskSummary = {
  readonly tasks: number;
  readonly successes: number;
  readonly rate: number;
  readonly meanCostUsd: number;
};

export function taskSummary(records: readonly TaskRecord[]): TaskSummary {
  const tasks = records.length;
  const successes = records.filter((record) => record.success).length;
  const spent = records.reduce((sum, record) => sum + record.costUsd, 0);
  return {
    tasks,
    successes,
    rate: tasks === 0 ? 0 : successes / tasks,
    meanCostUsd: tasks === 0 ? 0 : spent / tasks,
  };
}

export function summaryText(records: readonly TaskRecord[]): string {
  const summary = taskSummary(records);
  return `measured ${String(summary.tasks)} success rate ${String(summary.rate)} mean cost ${String(summary.meanCostUsd)}`;
}
