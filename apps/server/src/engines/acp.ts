import { spawn, type ChildProcess } from "node:child_process";
import type { PermissionMode } from "@chaeyn/maru-protocol";
import { field, list, Peer, RpcError, text } from "../providers/agent/jsonrpc.js";
import { clip } from "./transcript.js";
import type { TranscriptRow } from "./transcript.js";
import { notInstalledText, resolveEngine, withBinDir } from "./resolve.js";
import type { WorkerEngine } from "./worker.js";

const SUMMARY_MAX = 200;
const CANCEL_GRACE_MS = 200;
const KILL_AFTER_MS = 1_000;
const DEFAULT_MODES = { guarded: [] } as const;

export type AcpStatus = {
  readonly args: readonly string[];
  readonly signedInField: string;
};

export type AcpEngineConfig = {
  readonly name: string;
  readonly label: string;
  readonly command: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly installDirs?: readonly string[];
  readonly versionArgs?: readonly string[];
  readonly modes?: Readonly<Partial<Record<PermissionMode, readonly string[]>>>;
  readonly status?: AcpStatus;
  readonly authMethod?: string;
};

const SIGN_IN_NEEDED = "AcpSignInNeeded";

export function isAcpSignInNeeded(error: unknown): boolean {
  return error instanceof Error && error.name === SIGN_IN_NEEDED;
}

function signInNeeded(message: string): Error {
  const error = new Error(message);
  error.name = SIGN_IN_NEEDED;
  return error;
}

export type AcpWorkerOptions = {
  readonly folder: string;
  readonly prompt: string;
  readonly mode?: PermissionMode;
  readonly env?: NodeJS.ProcessEnv;
};

export type AcpTurn = {
  readonly stopReason: string;
  readonly rows: readonly TranscriptRow[];
};

export type AcpRowsListener = (rows: readonly TranscriptRow[]) => void;

export type AcpWorker = {
  readonly sessionId: string;
  readonly rows: readonly TranscriptRow[];
  readonly first: Promise<AcpTurn>;
  readonly exited: Promise<number | null>;
  steer(prompt: string): Promise<AcpTurn>;
  stop(): Promise<void>;
  onRows(listener: AcpRowsListener): () => void;
};

type AcpState = {
  rows: readonly TranscriptRow[];
  openAssistant: number;
  sessionId: string;
  readonly mode: PermissionMode;
  finished: boolean;
  readonly listeners: Set<AcpRowsListener>;
};

export function acpEngine(config: AcpEngineConfig): WorkerEngine {
  const bin = config.command[0];
  if (bin === undefined || bin.length === 0) throw new Error("the acp engine needs a command");
  return {
    name: config.name,
    label: config.label,
    bin,
    installDirs: config.installDirs ?? [],
    versionArgs: config.versionArgs ?? ["--version"],
    signInArgs: config.status?.args ?? null,
    ...(config.status === undefined ? {} : { signInField: config.status.signedInField }),
    transcript: "live",
    modes: config.modes ?? DEFAULT_MODES,
  };
}

export async function startAcpWorker(config: AcpEngineConfig, options: AcpWorkerOptions): Promise<AcpWorker> {
  const bin = config.command[0];
  if (bin === undefined || bin.length === 0) throw new Error("the acp engine needs a command");
  const env = childEnv(options.env ?? process.env, config.env ?? {});
  const located = await resolveEngine({ label: config.label, bin, installDirs: config.installDirs ?? [] }, env);
  if (!located.found) throw new Error(notInstalledText(config, located.checked));
  const child = spawn(located.path, [...config.command.slice(1)], {
    cwd: options.folder,
    env: withBinDir(env, located.path),
    stdio: ["pipe", "pipe", "ignore"],
  });
  const stdin = child.stdin;
  const stdout = child.stdout;
  const state: AcpState = {
    rows: [],
    openAssistant: -1,
    sessionId: "",
    mode: options.mode ?? "guarded",
    finished: false,
    listeners: new Set(),
  };
  const peer = new Peer(stdout, stdin, {
    notify: (method, params) => {
      onNotify(state, method, params);
    },
    request: (method, params) => answerPermission(state, method, params),
  });
  let resolveExited: (code: number | null) => void = () => undefined;
  const exited = new Promise<number | null>((resolve) => {
    resolveExited = resolve;
  });
  child.on("error", (error) => {
    peer.fail(error);
    resolveExited(null);
  });
  child.on("exit", (code) => {
    peer.fail(new Error("the acp agent exited"));
    resolveExited(code);
  });
  let chain: Promise<unknown> = Promise.resolve();
  const sequence = (prompt: string): Promise<AcpTurn> => {
    const turn = chain.then(() => sendPrompt(state, peer, prompt));
    chain = turn.then(
      () => undefined,
      () => undefined,
    );
    return turn;
  };
  try {
    const initialized = await peer.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "maru", version: "0.0.0" },
    });
    if (field(initialized, "protocolVersion") !== 1) throw new Error("the agent protocol is not version 1");
    if (config.authMethod !== undefined) await authenticate(peer, config.authMethod);
    const opened = await peer.request("session/new", { cwd: options.folder, mcpServers: [] }).catch((error: unknown) => {
      throw signInNeededOr(error);
    });
    const sessionId = text(field(opened, "sessionId"));
    if (sessionId === undefined) throw new Error("session/new returned no session");
    state.sessionId = sessionId;
  } catch (error) {
    peer.fail(new Error("the acp worker did not start"));
    await endChild(child);
    throw error;
  }
  const first = sequence(options.prompt);
  first.catch(() => undefined);
  const steer = (prompt: string): Promise<AcpTurn> => {
    cancel(state, peer);
    return sequence(prompt);
  };
  const stop = async (): Promise<void> => {
    if (state.finished) return;
    state.finished = true;
    cancel(state, peer);
    await Promise.race([chain, delay(CANCEL_GRACE_MS)]);
    await endChild(child);
  };  return {
    get sessionId(): string {
      return state.sessionId;
    },
    get rows(): readonly TranscriptRow[] {
      return state.rows;
    },
    first,
    exited,
    steer,
    stop,
    onRows(listener: AcpRowsListener): () => void {
      state.listeners.add(listener);
      return () => {
        state.listeners.delete(listener);
      };
    },
  };
}

export function acpPermissionChoice(
  mode: PermissionMode,
  options: readonly { readonly optionId: string; readonly kind: string }[],
): { readonly outcome: "selected"; readonly optionId: string } | { readonly outcome: "cancelled" } {
  const wanted = mode === "read-only" ? ["reject_once", "reject_always"] : ["allow_once", "allow_always"];
  const match = options.find((option) => wanted.includes(option.kind));
  if (match === undefined) return { outcome: "cancelled" };
  return { outcome: "selected", optionId: match.optionId };
}

async function authenticate(peer: Peer, methodId: string): Promise<void> {
  try {
    await peer.request("authenticate", { methodId });
  } catch (error) {
    throw signInNeeded(error instanceof Error ? error.message : "authenticate failed");
  }
}

function signInNeededOr(error: unknown): unknown {
  if (error instanceof RpcError && /authenticat/i.test(error.message)) return signInNeeded(error.message);
  return error;
}

function cancel(state: AcpState, peer: Peer): void {
  if (state.sessionId.length === 0) return;
  peer.notify("session/cancel", { sessionId: state.sessionId });
}

async function sendPrompt(state: AcpState, peer: Peer, prompt: string): Promise<AcpTurn> {
  if (state.finished) throw new Error("the acp worker has stopped");
  state.rows = [...state.rows, { kind: "user", text: prompt }];
  state.openAssistant = -1;
  publish(state);
  const result = await peer.request("session/prompt", {
    sessionId: state.sessionId,
    prompt: [{ type: "text", text: prompt }],
  });
  state.openAssistant = -1;
  publish(state);
  return { stopReason: text(field(result, "stopReason")) ?? "end_turn", rows: state.rows };
}

function onNotify(state: AcpState, method: string, params: unknown): void {
  if (method !== "session/update") return;
  const sessionId = text(field(params, "sessionId"));
  if (sessionId === undefined || sessionId !== state.sessionId) return;
  const update = field(params, "update");
  const kind = text(field(update, "sessionUpdate"));
  if (kind === "agent_message_chunk") {
    const content = field(update, "content");
    if (text(field(content, "type")) !== "text") return;
    if (appendAssistant(state, text(field(content, "text")) ?? "")) publish(state);
    return;
  }
  if (kind === "tool_call") {
    if (addStep(state, update)) publish(state);
    return;
  }
  if (kind === "tool_call_update") {
    if (settleStep(state, update)) publish(state);
  }
}

function appendAssistant(state: AcpState, value: string): boolean {
  if (value.length === 0) return false;
  const open = state.rows[state.openAssistant];
  if (open !== undefined && open.kind === "assistant") {
    const index = state.openAssistant;
    state.rows = state.rows.map((row, at): TranscriptRow => (at === index ? { kind: "assistant", text: open.text + value } : row));
    return true;
  }
  state.openAssistant = state.rows.length;
  state.rows = [...state.rows, { kind: "assistant", text: value }];
  return true;
}

function addStep(state: AcpState, update: unknown): boolean {
  const id = text(field(update, "toolCallId"));
  if (id === undefined) return false;
  const tool = text(field(update, "title")) ?? text(field(update, "kind")) ?? "tool";
  const summary = clip(JSON.stringify(field(update, "rawInput") ?? {}), SUMMARY_MAX);
  state.openAssistant = -1;
  state.rows = [...state.rows, { kind: "step", id, tool, summary, state: "running" }];
  return true;
}

function settleStep(state: AcpState, update: unknown): boolean {
  const id = text(field(update, "toolCallId"));
  const status = text(field(update, "status"));
  if (id === undefined || status === undefined) return false;
  const next = stepState(status);
  if (next === null) return false;
  const index = state.rows.findIndex((row) => row.kind === "step" && row.id === id);
  const target = state.rows[index];
  if (target === undefined || target.kind !== "step") return false;
  state.rows = state.rows.map((row, at): TranscriptRow => (at === index ? { ...target, state: next } : row));
  return true;
}

function stepState(status: string): "running" | "done" | "error" | null {
  if (status === "completed") return "done";
  if (status === "failed") return "error";
  if (status === "pending" || status === "in_progress") return "running";
  return null;
}

function answerPermission(state: AcpState, method: string, params: unknown): Promise<unknown> {
  if (method !== "session/request_permission") {
    return Promise.reject(new RpcError(-32601, `no handler for ${method}`));
  }
  const options = list(field(params, "options")).flatMap((option) => {
    const optionId = text(field(option, "optionId"));
    const kind = text(field(option, "kind"));
    if (optionId === undefined || kind === undefined) return [];
    return [{ optionId, kind }];
  });
  const choice = acpPermissionChoice(state.mode, options);
  if (choice.outcome === "cancelled") return Promise.resolve({ outcome: { outcome: "cancelled" } });
  return Promise.resolve({ outcome: { outcome: "selected", optionId: choice.optionId } });
}

function publish(state: AcpState): void {
  for (const listener of state.listeners) listener(state.rows);
}

function endChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const kill = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }, KILL_AFTER_MS);
    child.once("exit", () => {
      clearTimeout(kill);
      resolve();
    });
    child.kill("SIGTERM");
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function childEnv(base: NodeJS.ProcessEnv, extra: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(base)) {
    if (typeof value === "string") env[key] = value;
  }
  for (const [key, value] of Object.entries(extra)) env[key] = value;
  return env;
}
