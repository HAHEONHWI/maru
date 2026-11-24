import { spawn, type ChildProcess } from "node:child_process";
import { chmod, mkdir } from "node:fs/promises";
import type { Readable, Writable } from "node:stream";
import { describeSshFailure, remotePath, shellQuote, sshErrorLine, sshOptions } from "@chaeyn/maru-runner";

const KILL_AFTER_MS = 1_000;
const DIRECTORY_MODE = 0o700;
const STDERR_MAX = 8_192;
const PGID_LINE = /^maru-acp-pgid ([1-9][0-9]{0,9})$/;
const NO_FOLDER = "maru-acp: no-folder";
const NOT_INSTALLED = "maru-acp: not-installed";
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Directories added on a remote host. The tmux launcher adds `~/.local/bin`,
 * Homebrew, and `/usr/local/bin`. ACP also needs Grok's installer directory,
 * the npm prefix, and nvm's node.
 */
const REMOTE_PATH_DIRS = "$HOME/.grok/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$HOME/.npm-global/bin";

/**
 * How an ACP agent process is started. The session speaks JSON-RPC on these
 * streams and does not know whether the process is local, over ssh, or, later,
 * on a joined device.
 */
export interface AcpTransport {
  readonly stdout: Readable;
  readonly stdin: Writable;
  /** The process stderr, when it is a pipe. The session drains it. */
  readonly stderr: Readable | null;
  /** Exit code, or null when the process ended on a signal or never started. */
  readonly exited: Promise<number | null>;
  /**
   * Why the link failed, when that is not the agent's own exit. Null for a
   * normal exit. Set before `exited` resolves.
   */
  failure(): string | null;
  stop(): Promise<void>;
}

export interface LocalAcpSpawn {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
}

export interface SshAcpTarget {
  readonly host: string;
  readonly deviceName: string;
  readonly socketDir: string;
  readonly folder: string;
  readonly command: readonly string[];
  readonly remoteEnv: Readonly<Record<string, string>>;
  readonly localEnv: NodeJS.ProcessEnv;
  readonly label: string;
}

/**
 * PATH additions a Worker launched over ssh shares with the agent probe.
 * nvm's node goes in front, so it is the `node` on PATH when the system also has one.
 */
export function remoteAgentPathPrelude(): string {
  return `if [ -d "$HOME/.nvm/versions/node" ]; then
  for _maru_nvm in "$HOME"/.nvm/versions/node/*/bin; do
    [ -d "$_maru_nvm" ] || continue
    PATH="$_maru_nvm:$PATH"
  done
  unset _maru_nvm
fi
PATH="${REMOTE_PATH_DIRS}:$PATH"
export PATH`;
}

export function localAcpTransport(spawned: LocalAcpSpawn): AcpTransport {
  const child = spawn(spawned.command, [...spawned.args], {
    cwd: spawned.cwd,
    env: spawned.env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  return fromChild(child, () => null, (error) => error.message);
}

export async function openSshAcpTransport(target: SshAcpTarget): Promise<AcpTransport> {
  await mkdir(target.socketDir, { recursive: true, mode: DIRECTORY_MODE });
  await chmod(target.socketDir, DIRECTORY_MODE);
  const child = spawn("ssh", [...sshOptions({ host: target.host, socketDir: target.socketDir }), target.host, sshAcpCommand(target)], {
    env: target.localEnv,
    stdio: ["pipe", "pipe", "pipe"],
  });
  return sshChild(child, target);
}

/** The remote command: `cd` into the folder, then the login PATH, then the agent in its own process group. */
export function sshAcpCommand(target: Pick<SshAcpTarget, "folder" | "command" | "remoteEnv">): string {
  const bin = target.command[0] ?? "";
  const args = target.command.map((arg) => shellQuote(arg)).join(" ");
  const exports = Object.entries(target.remoteEnv)
    .filter(([name]) => ENV_NAME.test(name))
    .map(([name, value]) => `export ${name}=${shellQuote(value)}`)
    .join("\n");
  return `set -u
cd ${shellFolder(target.folder)} 2>/dev/null || { echo '${NO_FOLDER}' >&2; exit 127; }
${loginPathPrelude()}
${exports}
command -v ${shellQuote(bin)} >/dev/null 2>&1 || { echo '${NOT_INSTALLED}' >&2; exit 127; }
# A background job's stdin is /dev/null unless it is redirected from another fd.
exec 3<&0
if command -v setsid >/dev/null 2>&1; then
  setsid ${args} <&3 >&1 2>/dev/null &
  pid=$!
  echo "maru-acp-pgid $pid" >&2
  trap 'kill -TERM -$pid 2>/dev/null; kill -KILL -$pid 2>/dev/null; wait "$pid"; exit 129' HUP TERM INT
  wait "$pid"
  exit $?
fi
echo "maru-acp-pgid $$" >&2
exec ${args}
`;
}

function loginPathPrelude(): string {
  return `_maru_shell=\${SHELL:-/bin/sh}
_maru_login_path=$(
  "$_maru_shell" -lc 'printf "MARU_PATH:%s\\n" "$PATH"' </dev/null 2>/dev/null | sed -n 's/^MARU_PATH://p' | tail -n 1
)
if [ -n "\${_maru_login_path:-}" ]; then PATH="$_maru_login_path"; fi
unset _maru_login_path _maru_shell
${remoteAgentPathPrelude()}`;
}

function shellFolder(folder: string): string {
  return folder === "~" ? '"$HOME"' : remotePath(folder);
}

function sshChild(child: ChildProcess, target: SshAcpTarget): AcpTransport {
  const stderr = collectStderr(child);
  const transport = fromChild(child, (code, signal, stopping) => sshFailure(target, code, signal, stderr.text, stopping), spawnFailure);
  const stop = transport.stop.bind(transport);
  return {
    ...transport,
    stop: async () => {
      const group = pgidIn(stderr.text);
      await Promise.all([group === null ? Promise.resolve() : killGroup(target, group), stop()]);
    },
  };
}

function collectStderr(child: ChildProcess): { text: string } {
  const sink = { text: "" };
  const stream = child.stderr;
  if (stream === null) return sink;
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    if (sink.text.length >= STDERR_MAX) return;
    sink.text += chunk;
  });
  return sink;
}

function fromChild(
  child: ChildProcess,
  classify: (code: number | null, signal: NodeJS.Signals | null, stopping: boolean) => string | null,
  onSpawnError: (error: Error) => string,
): AcpTransport {
  const stdin = child.stdin;
  const stdout = child.stdout;
  if (stdin === null || stdout === null) throw new Error("the acp transport has no stdio");
  let failure: string | null = null;
  let stopping = false;
  let settled = false;
  const exited = new Promise<number | null>((resolve) => {
    const finish = (code: number | null, signal: NodeJS.Signals | null, classifyExit: boolean): void => {
      if (settled) return;
      settled = true;
      if (classifyExit) {
        const reason = classify(code, signal, stopping);
        if (failure === null && reason !== null) failure = reason;
      }
      resolve(code);
    };
    child.on("error", (error: Error) => {
      if (failure === null && !stopping) failure = onSpawnError(error);
      finish(null, null, false);
    });
    // `close` runs after stderr is read, so a drop reason is still there.
    child.on("close", (code, signal) => {
      finish(code, signal, true);
    });
  });
  return {
    stdin,
    stdout,
    stderr: child.stderr,
    exited,
    failure: () => failure,
    stop: async () => {
      stopping = true;
      await endChild(child);
    },
  };
}

function sshFailure(
  target: SshAcpTarget,
  code: number | null,
  signal: NodeJS.Signals | null,
  stderr: string,
  stopping: boolean,
): string | null {
  if (stderr.includes(NO_FOLDER)) return `the folder ${target.folder} does not exist`;
  if (stderr.includes(NOT_INSTALLED)) return `${target.label} is not installed on the device ${target.deviceName}`;
  if (code === 0 && signal === null) return null;
  const detail = sshDetail(stderr);
  if (detail !== null && (code === 255 || code === null || signal !== null)) return `ssh to ${target.host} failed: ${detail}`;
  if (code !== null && code !== 255 && signal === null) return null;
  if (stopping) return null;
  if (code === 255) return describeSshFailure(target.host, code, stderr);
  return `the ssh connection to ${target.host} dropped`;
}

function sshDetail(stderr: string): string | null {
  const cleaned = stderr
    .split("\n")
    .filter((line) => !line.startsWith("maru-acp-pgid") && !line.includes(NO_FOLDER) && !line.includes(NOT_INSTALLED))
    .join("\n");
  return sshErrorLine(cleaned);
}

function pgidIn(stderr: string): string | null {
  for (const line of stderr.split("\n")) {
    const match = PGID_LINE.exec(line.trim());
    const pgid = match?.[1];
    if (pgid !== undefined) return pgid;
  }
  return null;
}

function killGroup(target: SshAcpTarget, pgid: string): Promise<void> {
  return new Promise((resolve) => {
    const command = `kill -TERM -${pgid} 2>/dev/null; kill -KILL -${pgid} 2>/dev/null`;
    const killer = spawn("ssh", [...sshOptions({ host: target.host, socketDir: target.socketDir }), target.host, command], {
      env: target.localEnv,
      stdio: "ignore",
    });
    const timer = setTimeout(() => {
      killer.kill("SIGKILL");
      resolve();
    }, KILL_AFTER_MS);
    const done = (): void => {
      clearTimeout(timer);
      resolve();
    };
    killer.on("error", done);
    killer.on("exit", done);
  });
}

function endChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(kill);
      resolve();
    };
    const kill = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {
          finish();
          return;
        }
      }
      finish();
    }, KILL_AFTER_MS);
    child.once("exit", finish);
    try {
      child.kill("SIGTERM");
    } catch {
      finish();
    }
  });
}

function spawnFailure(error: Error): string {
  return errnoOf(error) === "ENOENT" ? "Could not start ssh. Is OpenSSH installed?" : error.message;
}

function errnoOf(error: Error): string | undefined {
  if (!("code" in error)) return undefined;
  const code = error.code;
  return typeof code === "string" ? code : undefined;
}
