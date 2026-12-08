import { execFile, fork, type ChildProcess } from "node:child_process";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { VOICE_SAMPLE_RATE } from "@chaeyn/maru-protocol";
import { voiceDir } from "./install.js";
import { NANO_DIR, RUNTIME_DIR } from "./pinned.js";
import type { SttEngine } from "./registry.js";

export const NANO_MEMORY_CAP_BYTES = 2 * 1024 ** 3;
const IDLE_MS = 5 * 60_000;
const POLL_MS = 500;
const BASE_TIMEOUT_MS = 120_000;
const BYTES_PER_SECOND = VOICE_SAMPLE_RATE * 2;
const STDERR_KEEP = 2_000;

export interface NanoOptions {
  readonly dataDir: string;
  readonly installed: () => Promise<boolean>;
  readonly worker?: string;
  readonly memoryCapBytes?: number;
  readonly idleMs?: number;
  readonly pollMs?: number;
  readonly baseTimeoutMs?: number;
  readonly rss?: (pid: number) => Promise<number | null>;
}

export interface NanoEngine extends SttEngine {
  readonly pid: () => number | null;
  stop(): void;
}

type Reply = { readonly id: number; readonly text: string } | { readonly id: number; readonly error: string };

interface Waiting {
  resolve(text: string): void;
  reject(error: Error): void;
}

interface Worker {
  readonly child: ChildProcess;
  readonly waiting: Map<number, Waiting>;
  stderr: string;
  death: string | null;
}

export function workerScript(): string {
  const here = fileURLToPath(import.meta.url);
  return join(dirname(here), `nano-worker${here.endsWith(".ts") ? ".ts" : ".js"}`);
}

export async function processRss(pid: number): Promise<number | null> {
  if (process.platform === "linux") {
    try {
      const line = (await readFile(`/proc/${String(pid)}/status`, "utf8")).split("\n").find((entry) => entry.startsWith("VmRSS:"));
      return line === undefined ? null : Number.parseInt(line.split(/\s+/)[1] ?? "", 10) * 1024;
    } catch {
      return null;
    }
  }
  return new Promise((resolve) => {
    execFile("ps", ["-o", "rss=", "-p", String(pid)], (error, stdout) => {
      const kb = Number.parseInt(stdout.trim(), 10);
      resolve(error === null && Number.isFinite(kb) ? kb * 1024 : null);
    });
  });
}

export function cohereNano(options: NanoOptions): NanoEngine {
  const cap = options.memoryCapBytes ?? NANO_MEMORY_CAP_BYTES;
  const idleMs = options.idleMs ?? IDLE_MS;
  const pollMs = options.pollMs ?? POLL_MS;
  const baseTimeoutMs = options.baseTimeoutMs ?? BASE_TIMEOUT_MS;
  const rss = options.rss ?? processRss;
  const root = voiceDir(options.dataDir);
  let worker: Worker | null = null;
  let next = 0;
  let idle: NodeJS.Timeout | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  const kill = (current: Worker, reason: string): void => {
    current.death ??= reason;
    current.child.kill("SIGKILL");
  };

  const spawn = (): Worker => {
    const child = fork(options.worker ?? workerScript(), [join(root, NANO_DIR), join(root, RUNTIME_DIR)], {
      execArgv: [],
      serialization: "advanced",
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    });
    const current: Worker = { child, waiting: new Map(), stderr: "", death: null };
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (text: string) => {
      current.stderr = (current.stderr + text).slice(-STDERR_KEEP);
    });
    child.on("message", (reply: Reply) => {
      const waiting = current.waiting.get(reply.id);
      if (waiting === undefined) return;
      current.waiting.delete(reply.id);
      if ("text" in reply) waiting.resolve(reply.text);
      else waiting.reject(new Error(`the built-in engine failed: ${reply.error.slice(0, 200)}`));
    });
    const ended = (): void => {
      if (worker === current) worker = null;
      const last = current.stderr.trim().split("\n").at(-1)?.slice(0, 200);
      const message = current.death ?? (last === undefined || last.length === 0 ? "the built-in engine stopped" : `the built-in engine stopped: ${last}`);
      for (const waiting of current.waiting.values()) waiting.reject(new Error(message));
      current.waiting.clear();
    };
    child.on("exit", ended);
    child.on("error", ended);
    return current;
  };

  const stopIdle = (): void => {
    if (idle !== null) clearTimeout(idle);
    idle = null;
  };

  const ask = async (audio: Uint8Array, language: string | null, signal: AbortSignal): Promise<string> => {
    stopIdle();
    worker ??= spawn();
    const current = worker;
    const id = (next += 1);
    const watch = setInterval(() => {
      const pid = current.child.pid;
      if (pid === undefined) return;
      void rss(pid).then((bytes) => {
        if (bytes !== null && bytes > cap) kill(current, `the built-in engine used more than ${String(Math.round(cap / 1024 ** 3))} GB of memory and was stopped`);
      });
    }, pollMs);
    const timeoutMs = baseTimeoutMs + Math.ceil((audio.byteLength / BYTES_PER_SECOND) * 2000);
    const timer = setTimeout(() => {
      kill(current, `the built-in engine took longer than ${String(Math.ceil(timeoutMs / 1000))} seconds`);
    }, timeoutMs);
    try {
      return await new Promise<string>((resolve, reject) => {
        if (signal.aborted) {
          reject(new Error("cancelled"));
          return;
        }
        current.waiting.set(id, { resolve, reject });
        signal.addEventListener("abort", () => {
          current.waiting.delete(id);
          reject(new Error("cancelled"));
        }, { once: true });
        current.child.send({ id, audio, language });
      });
    } finally {
      clearInterval(watch);
      clearTimeout(timer);
      if (worker === current && current.waiting.size === 0) {
        idle = setTimeout(() => {
          if (worker === current) kill(current, "unloaded after idle");
        }, idleMs);
        idle.unref();
      }
    }
  };

  return {
    id: "cohere-nano",
    backend: "builtin",
    remote: false,
    async check() {
      return (await options.installed()) ? { ready: true } : { ready: false, reason: "not_installed" };
    },
    async *stream(audio, { language, signal }) {
      const chunks: Uint8Array[] = [];
      for await (const chunk of audio) chunks.push(chunk);
      const pcm = Buffer.concat(chunks);
      const run = queue.then(() => ask(pcm, language, signal));
      queue = run.catch(() => undefined);
      yield { text: await run, final: true };
    },
    pid: () => worker?.child.pid ?? null,
    stop() {
      stopIdle();
      if (worker !== null) kill(worker, "Maru Server stopped");
    },
  };
}
