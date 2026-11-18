import { describe, expect, it } from "vitest";
import {
  defaultWorkerCapabilities,
  emptyControlFile,
  enqueueControlRequest,
  parseControlFile,
  resolveWorkerCapabilities,
  type WorkerRecord,
} from "./index.js";

const base: WorkerRecord = {
  version: 1,
  id: "20261117-demo",
  title: "Demo local agent",
  kind: "local-agent",
  where: { kind: "gateway", label: "gateway host" },
  status: "running",
  startedAt: "2026-11-17T10:00:00.000Z",
  updatedAt: "2026-11-17T10:05:00.000Z",
  stoppable: true,
};

describe("worker control", () => {
  it("defaults local-agent capabilities", () => {
    expect(defaultWorkerCapabilities("local-agent", { stoppable: true })).toEqual(
      expect.arrayContaining(["steer", "takeControl", "release", "stop"]),
    );
  });

  it("hides stop when stoppable is false", () => {
    expect(resolveWorkerCapabilities({ ...base, stoppable: false })).not.toContain("stop");
  });

  it("adds open when a link exists", () => {
    expect(
      resolveWorkerCapabilities({
        ...base,
        links: { url: "https://example.com/run/1" },
      }),
    ).toContain("open");
  });

  it("hides controls Desktop has no path for", () => {
    const { stoppable: _stoppable, ...unset } = base;
    const cloud: WorkerRecord = { ...unset, kind: "cloud-agent" };
    expect(resolveWorkerCapabilities(cloud)).toEqual([]);
    expect(resolveWorkerCapabilities(base)).toEqual(expect.arrayContaining(["steer", "stop"]));
    expect(resolveWorkerCapabilities(base)).not.toContain("takeControl");
    expect(
      resolveWorkerCapabilities({ ...base, attach: { kind: "tmux", target: "maru-jobs:demo" } }),
    ).toEqual(expect.arrayContaining(["steer", "stop", "takeControl", "release"]));
  });

  it("round-trips a control inbox enqueue", () => {
    const file = emptyControlFile(base.id);
    const next = enqueueControlRequest(file, {
      version: 1,
      id: "req-1",
      workerId: base.id,
      action: "steer",
      text: "focus on tests",
      createdAt: "2026-11-17T10:06:00.000Z",
      status: "pending",
    });
    const parsed = parseControlFile(JSON.parse(JSON.stringify(next)));
    expect(parsed?.pending).toHaveLength(1);
    expect(parsed?.pending[0]?.action).toBe("steer");
  });
});
