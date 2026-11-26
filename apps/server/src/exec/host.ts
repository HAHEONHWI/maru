import { spawn, type ChildProcess } from "node:child_process";
import { constants } from "node:os";
import { join } from "node:path";
import {
  createSshExec,
  createTmux,
  describeSshFailure,
  resolveLoginPath,
  shellQuote,
  sshOptions,
  sshTmux,
  type SshTarget,
  type Tmux,
} from "@chaeyn/maru-runner";
import { EXEC_OUTPUT_MAX } from "@chaeyn/maru-protocol";
import { MethodError } from "../protocol/errors.js";
import { exitOf } from "./output.js";

/** How one shell script ended. `code` is 0 to 255; `timedOut` is true when the time ran out first. */
export interface ShellRun {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
}

/** A machine a command can run on: the primary itself, an ssh host, or (on the device) a joined device. */
export interface ExecHost {
  /** Runs a POSIX sh script with the device's login PATH and no stdin. */
  run(script: string, timeoutMs: number, signal?: AbortSignal): Promise<ShellRun>;
  /** tmux on that machine, for a command the person types into. */
  readonly tmux: Tmux;
  /** The argv a tmux pane runs to run `script` with the login PATH. */
  paneCommand(script: string): readonly string[];
}

/** Kept per stream while a command runs, so a chatty command does not grow without bound. */
const KEEP = EXEC_OUTPUT_MAX * 4;
const KILL_GRACE_MS = 2000;
const SSH_FAILED = 255;

const loginPaths = new WeakMap<NodeJS.ProcessEnv, Promise<string>>();

function loginPathOf(env: NodeJS.ProcessEnv): Promise<string> {
  const known = loginPaths.get(env);
  if (known !== undefined) return known;
  const resolved = resolveLoginPath(env);
  loginPaths.set(env, resolved);
  return resolved;
}

/** This machine. The PATH is the one a login shell of the person sets up. */
export async function localHost(env: NodeJS.ProcessEnv): Promise<ExecHost> {
  const path = await loginPathOf(env);
  const runEnv = { ...env, PATH: path };
  return {
    run: (script, timeoutMs, signal) => runChild(spawn("/bin/sh", ["-c", script], childOptions(runEnv)), timeoutMs, signal),
    tmux: createTmux(env),
    paneCommand: (script) => ["/usr/bin/env", `PATH=${path}`, "/bin/sh", "-c", script],
  };
}

/** An ssh device. The script runs under the remote login shell; a failed connection is `unavailable`. */
export function sshHost(alias: string, dataDir: string, env: NodeJS.ProcessEnv): ExecHost {
  const target: SshTarget = { host: alias, socketDir: join(dataDir, "ssh") };
  const remote = (script: string): string => `exec "\${SHELL:-/bin/sh}" -lc ${shellQuote(script)}`;
  return {
    run: async (script, timeoutMs, signal) => {
      const child = spawn("ssh", [...sshOptions(target), alias, remote(script)], childOptions(env));
      const ran = await runChild(child, timeoutMs, signal);
      if (!ran.timedOut && ran.code === SSH_FAILED) {
        throw new MethodError("unavailable", describeSshFailure(alias, ran.code, ran.stderr).slice(0, 2000));
      }
      return ran;
    },
    tmux: sshTmux(createSshExec(target, undefined, env)),
    paneCommand: (script) => ["/bin/sh", "-c", remote(script)],
  };
}

function childOptions(env: NodeJS.ProcessEnv): Parameters<typeof spawn>[2] {
  return { env, stdio: ["ignore", "pipe", "pipe"], detached: true };
}

/** Collects a child's output, and ends its process group when the time runs out or `signal` aborts. */
function runChild(child: ChildProcess, timeoutMs: number, signal?: AbortSignal): Promise<ShellRun> {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const stop = (): void => {
      killGroup(child, "SIGTERM");
      setTimeout(() => {
        killGroup(child, "SIGKILL");
      }, KILL_GRACE_MS).unref();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    const onAbort = (): void => {
      stop();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
      stdout = (stdout + chunk).slice(-KEEP);
    });
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-KEEP);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(new MethodError("unavailable", `could not start a shell: ${error.message}`.slice(0, 2000)));
    });
    child.on("close", (code, killed) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve({ code: exitOf(code, killed, constants.signals), stdout, stderr, timedOut });
    });
  });
}

function killGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    child.kill(signal);
  }
}
