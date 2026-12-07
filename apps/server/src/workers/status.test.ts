import { describe, expect, it } from "vitest";
import { nextWorkerStatus, type RunFact, type WorkerFacts } from "./status.js";

function makeFacts(overrides: Partial<WorkerFacts> & { readonly status: WorkerFacts["status"]; readonly run: RunFact }): WorkerFacts {
  return { stopRequested: false, turnEnded: false, followUp: false, ...overrides };
}

describe("nextWorkerStatus", () => {
  it.each([
    {
      name: "keeps a failed worker that lost its window",
      input: makeFacts({ status: "failed", run: "gone" }),
      expected: null,
    },
    {
      name: "keeps a cancelled worker when the run failed",
      input: makeFacts({ status: "cancelled", run: "failed" }),
      expected: null,
    },
    {
      name: "keeps a stale worker while the run is running",
      input: makeFacts({ status: "stale", run: "running", turnEnded: true }),
      expected: null,
    },
    {
      name: "cancels a stopped worker whose turn end arrives first",
      input: makeFacts({ status: "running", run: "running", turnEnded: true, stopRequested: true }),
      expected: "cancelled",
    },
    {
      name: "reopens a done worker on a follow-up",
      input: makeFacts({ status: "done", run: "running", followUp: true }),
      expected: "running",
    },
    {
      name: "reopens a waiting worker on a follow-up",
      input: makeFacts({ status: "waiting", run: "running", followUp: true }),
      expected: "running",
    },
    {
      name: "reopens a blocked worker on a follow-up",
      input: makeFacts({ status: "blocked", run: "running", followUp: true }),
      expected: "running",
    },
    {
      name: "reopens a needs-input worker on a follow-up",
      input: makeFacts({ status: "needs-input", run: "running", followUp: true }),
      expected: "running",
    },
    {
      name: "marks a failed run failed",
      input: makeFacts({ status: "running", run: "failed" }),
      expected: "failed",
    },
    {
      name: "marks a failed run cancelled when stop was requested",
      input: makeFacts({ status: "running", run: "failed", stopRequested: true }),
      expected: "cancelled",
    },
    {
      name: "marks a succeeded run done",
      input: makeFacts({ status: "running", run: "succeeded" }),
      expected: "done",
    },
    {
      name: "marks a succeeded run cancelled when stop was requested",
      input: makeFacts({ status: "running", run: "succeeded", stopRequested: true }),
      expected: "cancelled",
    },
    {
      name: "marks a stopped run done",
      input: makeFacts({ status: "running", run: "stopped" }),
      expected: "done",
    },
    {
      name: "marks an interrupted run done",
      input: makeFacts({ status: "running", run: "interrupted" }),
      expected: "done",
    },
    {
      name: "marks a gone run cancelled when stop was requested",
      input: makeFacts({ status: "running", run: "gone", stopRequested: true }),
      expected: "cancelled",
    },
    {
      name: "keeps a done worker whose run is gone",
      input: makeFacts({ status: "done", run: "gone" }),
      expected: null,
    },
    {
      name: "marks a running worker done when the turn ended",
      input: makeFacts({ status: "running", run: "running", turnEnded: true }),
      expected: "done",
    },
    {
      name: "marks a queued worker done when the turn ended",
      input: makeFacts({ status: "queued", run: "running", turnEnded: true }),
      expected: "done",
    },
    {
      name: "starts a queued worker while the run is running",
      input: makeFacts({ status: "queued", run: "running" }),
      expected: "running",
    },
    {
      name: "keeps a running worker while the run is running",
      input: makeFacts({ status: "running", run: "running" }),
      expected: null,
    },
    {
      name: "keeps a needs-input worker whose turn ended",
      input: makeFacts({ status: "needs-input", run: "running", turnEnded: true }),
      expected: null,
    },
  ])("$name", ({ input, expected }) => {
    expect(nextWorkerStatus(input)).toBe(expected);
  });
});

describe("nextWorkerStatus on a stall", () => {
  it("marks a running worker stale once it stalls", () => {
    expect(nextWorkerStatus(makeFacts({ status: "running", run: "running", stalled: true }))).toBe("stale");
  });

  it("puts a stale worker back to running when it moves again", () => {
    expect(nextWorkerStatus(makeFacts({ status: "stale", run: "running", stalled: false }))).toBe("running");
  });

  it("keeps a stale worker stale while it stays quiet and ends it when the turn ends", () => {
    expect(nextWorkerStatus(makeFacts({ status: "stale", run: "running", stalled: true }))).toBeNull();
    expect(nextWorkerStatus(makeFacts({ status: "stale", run: "running", stalled: false, turnEnded: true }))).toBe("done");
  });

  it("fails a stale worker whose run failed", () => {
    expect(nextWorkerStatus(makeFacts({ status: "stale", run: "failed", stalled: true }))).toBe("failed");
  });

  it("ends a stale worker whose run exited, even with no stall fact", () => {
    expect(nextWorkerStatus(makeFacts({ status: "stale", run: "interrupted" }))).toBe("done");
    expect(nextWorkerStatus(makeFacts({ status: "stale", run: "interrupted", stopRequested: true }))).toBe("cancelled");
    expect(nextWorkerStatus(makeFacts({ status: "stale", run: "gone" }))).toBe("done");
    expect(nextWorkerStatus(makeFacts({ status: "stale", run: "running", turnEnded: true }))).toBeNull();
  });
});

