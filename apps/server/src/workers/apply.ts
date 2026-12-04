import type { Worker } from "@chaeyn/maru-protocol";
import type { LoopHost } from "../loop/engine.js";
import { nextWorkerStatus, type RunFact } from "./status.js";
import { readWorker, settleWorker } from "./workers.js";

export const ENDED_CAPABILITIES: Worker["capabilities"] = ["rerun"];

export interface RunFactView {
  readonly run: RunFact;
  readonly turnEnded: boolean;
  readonly stalled?: boolean;
  readonly progress?: string;
}

export function applyRunFact(host: LoopHost, id: string, view: RunFactView, followUp = false): Worker | null {
  const worker = readWorker(host.db, id);
  if (worker === null || worker.tmux === null) return worker;
  const status = nextWorkerStatus({
    status: worker.status,
    stopRequested: worker.stopRequested,
    run: view.run,
    turnEnded: view.turnEnded,
    followUp,
    ...(view.stalled === undefined ? {} : { stalled: view.stalled }),
  });
  const settled = settleWorker(host, id, {
    ...(status === null ? {} : { status }),
    ...(status === "stale" ? { stalled: true as const } : {}),
    ...(status === "failed" && view.progress !== undefined ? { progress: view.progress } : {}),
    ...(view.run === "running" ? {} : { capabilities: ENDED_CAPABILITIES }),
  });
  if (settled.updatedAt !== worker.updatedAt) host.hub.flush();
  return settled;
}
