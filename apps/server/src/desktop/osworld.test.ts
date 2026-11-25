import { describe, expect, it } from "vitest";
import { OSWORLD_SUBSET, taskSummary } from "./osworld.js";

describe("desktop task summary", () => {
  it("starts from an empty measured set", () => {
    expect(OSWORLD_SUBSET).toEqual(["libreoffice_writer_save", "file_manager_open", "chromium_navigate"]);
    expect(taskSummary([])).toEqual({ tasks: 0, successes: 0, rate: 0, meanCostUsd: 0 });
  });

  it("averages synthetic rows", () => {
    const summary = taskSummary([
      { task: "libreoffice_writer_save", success: true, costUsd: 0.2 },
      { task: "file_manager_open", success: false, costUsd: 0.4 },
    ]);
    expect(summary.tasks).toBe(2);
    expect(summary.successes).toBe(1);
    expect(summary.rate).toBe(0.5);
    expect(summary.meanCostUsd).toBeCloseTo(0.3);
  });
});
