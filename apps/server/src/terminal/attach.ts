import { randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { isPlainObject, parseJson } from "@chaeyn/maru-protocol";
import {
  createSshExec,
  createTmux,
  ptyEnv,
  sshPtyCommand,
  sshTmux,
  TMUX_UTF8,
  VIEWER_PREFIX,
  windowArg,
  type Pty,
  type SpawnPty,
  type Tmux,
  type TmuxTarget,
} from "@chaeyn/maru-runner";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import type { TerminalGrant, TicketStore } from "./tickets.js";

export type { SpawnPty };

const TERMINAL_PREFIX = "/terminal/";

const PLACEHOLDER_WINDOW = "maru-placeholder";

const DEFAULT_COLS = 80;
const DEFAULT_ROWS = 24;
const MIN_SIZE = 2;
const MAX_SIZE = 500;

const MAX_FRAME_BYTES = 1_000_000;

const SOCKET_OPEN = 1;

const CLOSE_NORMAL = 1000;
const CLOSE_GOING_AWAY = 1001;
const CLOSE_FAILED = 1011;

const CLOSE_HANDSHAKE_MS = 1_000;

export interface TerminalServices {
  readonly tickets: TicketStore;
  readonly dataDir: string;
  readonly runEnv: NodeJS.ProcessEnv;
}

export interface TerminalHandler {
  handle(request: IncomingMessage, socket: Duplex, head: Buffer): void;
  close(): Promise<void>;
}

interface Source {
  readonly tmux: Tmux;
  readonly ptyCommand: (args: readonly string[]) => [string, string[]];
}

interface Live {
  readonly socket: WebSocket;
  stop(): void;
}

interface TermSize {
  readonly cols: number;
  readonly rows: number;
}

export function isTerminalPath(url: string | undefined): boolean {
  return url !== undefined && url.startsWith(TERMINAL_PREFIX);
}

export async function loadNodePty(): Promise<SpawnPty> {
  const module = await import("node-pty");
  return (file, args, options) => {
    const base = { name: options.name, cols: options.cols, rows: options.rows, env: options.env };
    return options.cwd === undefined
      ? module.spawn(file, args, base)
      : module.spawn(file, args, { ...base, cwd: options.cwd });
  };
}

export function attachTerminals(services: TerminalServices, loadPty: () => Promise<SpawnPty>): TerminalHandler {
  const terminals = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_FRAME_BYTES,
    perMessageDeflate: false,
  });
  const live = new Set<Live>();
  let closing: Promise<void> | undefined;

  const track = (entry: Live): (() => void) => {
    live.add(entry);
    return () => {
      live.delete(entry);
    };
  };

  const session = async (socket: WebSocket, grant: TerminalGrant, spawnPty: SpawnPty): Promise<void> => {
    const viewer = `${VIEWER_PREFIX}${randomBytes(8).toString("hex")}`;
    const source = sourceOf(grant, services);
    const killViewer = (): void => {
      void source.tmux(["kill-session", "-t", `=${viewer}`]);
    };
    let pty: Pty;
    try {
      pty = await openViewer(source, grant, viewer, spawnPty, services.runEnv);
    } catch {
      killViewer();
      socket.close(CLOSE_FAILED, "attach failed");
      return;
    }
    const cleanup = (): void => {
      pty.kill();
      killViewer();
      untrack();
    };
    const untrack = track({ socket, stop: cleanup });
    pty.onData((chunk) => {
      if (socket.readyState !== SOCKET_OPEN) return;
      socket.send(Buffer.from(chunk, "utf8"), { binary: true });
    });
    pty.onExit((event) => {
      killViewer();
      untrack();
      socket.close(CLOSE_NORMAL, `exit:${String(event.exitCode)}`);
    });
    socket.on("message", (data, isBinary) => {
      const text = textOf(data);
      if (isBinary) {
        if (grant.mode === "control") pty.write(text);
        return;
      }
      const size = readSize(text);
      if (size !== null) pty.resize(size.cols, size.rows);
    });
    socket.on("close", cleanup);
    socket.on("error", cleanup);
  };

  const start = async (request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> => {
    const ticket = ticketOf(request.url);
    const grant = ticket === null ? null : services.tickets.redeem(ticket);
    if (grant === null) {
      refuse(socket, "403 Forbidden");
      return;
    }
    let spawnPty: SpawnPty;
    try {
      spawnPty = await loadPty();
    } catch {
      refuse(socket, "503 Service Unavailable");
      return;
    }
    try {
      terminals.handleUpgrade(request, socket, head, (opened) => {
        void session(opened, grant, spawnPty);
      });
    } catch {
      socket.destroy();
    }
  };

  const close = (): Promise<void> => {
    if (closing !== undefined) return closing;
    for (const entry of live) entry.socket.close(CLOSE_GOING_AWAY, "going away");
    closing = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        for (const entry of live) entry.socket.terminate();
      }, CLOSE_HANDSHAKE_MS);
      terminals.close((error) => {
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      });
    });
    return closing;
  };

  return {
    handle(request, socket, head) {
      void start(request, socket, head);
    },
    close,
  };
}

function sourceOf(grant: TerminalGrant, services: TerminalServices): Source {
  if (grant.sshAlias === null) {
    return {
      tmux: createTmux(services.runEnv),
      ptyCommand: (args) => ["tmux", [TMUX_UTF8, ...args]],
    };
  }
  const target = { host: grant.sshAlias, socketDir: join(services.dataDir, "ssh") };
  return {
    tmux: sshTmux(createSshExec(target, undefined, services.runEnv)),
    ptyCommand: (args) => sshPtyCommand(target, ["tmux", TMUX_UTF8, ...args]),
  };
}

async function openViewer(
  source: Source,
  grant: TerminalGrant,
  viewer: string,
  spawnPty: SpawnPty,
  env: NodeJS.ProcessEnv,
): Promise<Pty> {
  const target = targetOf(grant.tmuxTarget);
  if (target === null) throw new Error("the grant has no tmux target");
  const steps = [
    ["new-session", "-d", "-s", viewer, "-n", PLACEHOLDER_WINDOW, "sleep", "86400"],
    ["link-window", "-k", "-s", windowArg(target), "-t", `=${viewer}:=${PLACEHOLDER_WINDOW}`],
    ["set-option", "-t", `=${viewer}:`, "status", "off"],
  ];
  for (const args of steps) {
    const result = await source.tmux(args);
    if (!result.ok) throw new Error(`tmux ${args[0] ?? ""} failed`);
  }
  const flags = grant.mode === "watch" ? ["-r"] : [];
  const [file, args] = source.ptyCommand(["attach-session", ...flags, "-t", `=${viewer}`]);
  return spawnPty(file, args, {
    name: "xterm-256color",
    cols: DEFAULT_COLS,
    rows: DEFAULT_ROWS,
    env: ptyEnv(env),
  });
}

function targetOf(tmuxTarget: string): TmuxTarget | null {
  const at = tmuxTarget.indexOf(":");
  if (at <= 0 || at === tmuxTarget.length - 1) return null;
  return { session: tmuxTarget.slice(0, at), window: tmuxTarget.slice(at + 1) };
}

function ticketOf(url: string | undefined): string | null {
  if (url === undefined) return null;
  const path = url.split("?")[0] ?? "";
  if (!path.startsWith(TERMINAL_PREFIX)) return null;
  const ticket = path.slice(TERMINAL_PREFIX.length);
  return ticket === "" ? null : ticket;
}

function readSize(text: string): TermSize | null {
  const json = parseJson(text);
  if (!json.ok || !isPlainObject(json.value)) return null;
  if (json.value.type !== "resize") return null;
  const cols = json.value.cols;
  const rows = json.value.rows;
  if (!isSize(cols) || !isSize(rows)) return null;
  return { cols, rows };
}

function isSize(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= MIN_SIZE && value <= MAX_SIZE;
}

function textOf(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString("utf8");
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString("utf8");
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  return "";
}

function refuse(socket: Duplex, status: string): void {
  socket.once("finish", () => {
    socket.destroy();
  });
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}
