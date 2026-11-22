import type { Worker } from "@chaeyn/maru-protocol";
import type { LoopHost } from "../loop/engine.js";
import { nextWorkerStatus, type RunFact } from "./status.js";
import { readWorker, settleWorker } from "./workers.js";

export const ENDED_CAPABILITIES: Worker["capabilities"] = ["rerun"];

export interface RunFactView {
  readonly run: RunFact;
  readonly turnEnded: boolean;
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
  });
  const settled = settleWorker(host, id, {
    ...(status === null ? {} : { status }),
    ...(view.run === "running" ? {} : { capabilities: ENDED_CAPABILITIES }),
  });
  if (settled.updatedAt !== worker.updatedAt) host.hub.flush();
  return settled;
}
