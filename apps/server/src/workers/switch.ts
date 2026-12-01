import { copyFile, mkdir, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Params, Worker } from "@chaeyn/maru-protocol";
import { claudeAccountEnv } from "../accounts/claude-homes.js";
import { DIRECTORY_MODE } from "../daemon/paths.js";
import { readDevice } from "../devices/devices.js";
import { transcriptFollower, transcriptPlace } from "../engines/index.js";
import type { Caller } from "../protocol/dispatch.js";
import { MethodError } from "../protocol/errors.js";
import { launchWorker, openRun, stopRun, workerRun, type WorkerHost, type WorkerPlace } from "./launch.js";
import { findTranscript, knownTranscript, moveTranscript } from "./transcript.js";
import { ACCOUNT_ON_PRIMARY, claudeAccountFor, workerAccountEnv } from "./worker-account.js";
import { ownedWorker, remember, setWorkerAccount, settleWorker } from "./workers.js";

const SESSION_SUFFIX = ".jsonl";
const PROGRESS_MAX = 2000;
const NO_SESSION = "Maru could not find this Worker's Claude session, so it keeps running on its account.";

const switchKeys = new WeakMap<DatabaseSync, Map<string, string>>();
const switching = new WeakMap<DatabaseSync, Set<string>>();

export async function switchWorkerAccount(host: WorkerHost, caller: Caller, params: Params<"worker.switch">): Promise<Worker> {
  const remembered = switchKeys.get(host.db)?.get(params.key);
  if (remembered !== undefined) return ownedWorker(host.db, caller, remembered);
  const worker = ownedWorker(host.db, caller, params.id);
  const active = switching.get(host.db) ?? new Set<string>();
  switching.set(host.db, active);
  if (active.has(worker.id)) throw new MethodError("conflict", "this Worker is already moving to another account");
  active.add(worker.id);
  try {
    const moved = await moveWorker(host, worker, params.account);
    remember(switchKeys, host.db, params.key, moved.id);
    return moved;
  } finally {
    active.delete(worker.id);
  }
}

async function moveWorker(host: WorkerHost, worker: Worker, account: string): Promise<Worker> {
  const target = claudeAccountFor(host.db, worker.engine, account);
  if (worker.account === target.id) throw new MethodError("conflict", `this Worker already runs on ${target.label}`);
  if (worker.device === null || readDevice(host.db, worker.device)?.kind !== "primary") {
    throw new MethodError("invalid_params", ACCOUNT_ON_PRIMARY);
  }
  if (worker.folder === null) throw new MethodError("conflict", NO_SESSION);
  const run = openRun(host, worker);
  if (run === null || worker.tmux === null) throw new MethodError("conflict", NO_SESSION);
  const from = transcriptPlace(worker.engine, { ...host.runEnv, ...workerAccountEnv(worker) });
  const to = transcriptPlace(worker.engine, { ...host.runEnv, ...claudeAccountEnv(target.id) });
  if (from === null || to === null) throw new MethodError("conflict", NO_SESSION);
  if (from.root === to.root) throw new MethodError("conflict", `this Worker already runs on ${target.label}`);
  const followed = knownTranscript(host.db, worker.id, worker.tmux);
  const session = followed?.path ?? (await locateSession(host, worker, from));
  const inside = session === null ? null : relative(from.root, session);
  if (session === null || inside === null || inside.startsWith("..") || isAbsolute(inside)) {
    throw new MethodError("conflict", NO_SESSION);
  }
  const tmux = worker.tmux;
  settleWorker(host, worker.id, { tmux: null });
  const problem = await stopRun(run.source, run.target, run.id);
  if (problem !== null) {
    settleWorker(host, worker.id, { tmux });
    host.hub.flush();
    throw new MethodError("unavailable", problem);
  }
  const copied = join(to.root, inside);
  await mkdir(dirname(copied), { recursive: true, mode: DIRECTORY_MODE });
  await copyFile(session, copied);
  const size = (await stat(copied)).size;
  const carried = knownTranscript(host.db, worker.id, tmux) ?? followed;
  setWorkerAccount(host, worker.id, target.id);
  const launched = await relaunchOn(host, worker.id, { device: worker.device, folder: worker.folder }, basename(session, SESSION_SUFFIX));
  if (launched.tmux !== null) moveTranscript(host.db, worker.id, launched.tmux, copied, carried, size);
  return launched;
}

async function relaunchOn(host: WorkerHost, id: string, place: WorkerPlace, session: string): Promise<Worker> {
  try {
    return await launchWorker(host, id, place, session);
  } catch (error) {
    const progress = error instanceof Error ? error.message : "Maru could not start the Worker on the new account.";
    const failed = settleWorker(host, id, { status: "failed", progress: progress.slice(0, PROGRESS_MAX), capabilities: [] });
    host.hub.flush();
    return failed;
  }
}

async function locateSession(host: WorkerHost, worker: Worker, place: { readonly root: string; readonly depth: number }): Promise<string | null> {
  const follower = transcriptFollower(worker.engine);
  const run = await workerRun(host, worker);
  if (follower === null || run === null) return null;
  return findTranscript(place, follower, run);
}
