import { Readable } from "node:stream";
import type { Caller } from "../protocol/dispatch.js";
import { MethodError } from "../protocol/errors.js";
import { storeStream } from "../media/store.js";
import { botFolder } from "../permissions/paths.js";
import { desktopCallEffect } from "./effects.js";
import { isMacHostTool, runMacHost, runMacTool } from "./mac-bridge.js";
import { summaryText } from "./osworld.js";
import { containerPath, execPlan, hostPathInside } from "./plan.js";
import {
  publicSession,
  readSessions,
  withSessions,
  writeSessions,
  type DesktopContext,
  type DesktopRecord,
  type TaskRecord,
} from "./session.js";
import { viewPathFor } from "./view.js";

const TOOLS = new Set([
  "snapshot",
  "act",
  "screenshot",
  "click",
  "drag",
  "type",
  "key",
  "scroll",
  "shell",
  "file_put",
  "file_get",
  "takeover",
  "handback",
  "view",
  "status",
  "fallback",
  "record",
]);

const LIVE = new Set(["snapshot", "act", "screenshot", "click", "drag", "type", "key", "scroll", "shell", "file_put", "file_get"]);
const FALLBACK = new Set(["screenshot", "click", "drag", "type", "key", "scroll"]);
const OPEN_WHILE_PAUSED = new Set(["handback", "status", "view", "fallback", "takeover"]);

export type DesktopCallResult = {
  readonly ok: boolean;
  readonly text: string;
  readonly approval: "clear" | "required";
  readonly media: string | null;
  readonly paused: boolean;
  readonly viewPath: string | null;
};

export async function callDesktop(
  ctx: DesktopContext,
  caller: Caller,
  params: { readonly bot: string; readonly name: string; readonly arguments?: unknown },
): Promise<DesktopCallResult> {
  const args = argsOf(params.arguments);
  if (isMacHostTool(params.name)) return hostResult(await runMacHost(ctx, params.name, args));
  if (!TOOLS.has(params.name)) throw new MethodError("invalid_params", "unknown desktop tool");
  return withSessions(() => runCall(ctx, caller, params.bot, params.name, args));
}

async function runCall(
  ctx: DesktopContext,
  caller: Caller,
  bot: string,
  name: string,
  args: Record<string, unknown>,
): Promise<DesktopCallResult> {
  const sessions = await readSessions(ctx.dataDir);
  const index = sessions.findIndex((session) => session.bot === bot);
  const current = index >= 0 ? sessions[index] : undefined;
  if (current === undefined) throw new MethodError("not_found", "no desktop for that bot");
  if (current.takenOver && !OPEN_WHILE_PAUSED.has(name)) {
    return done(current, false, "The desktop is paused.", true, null);
  }
  if (name === "fallback") return done(current, true, JSON.stringify(current.fallback), current.takenOver, null);
  if (name === "status") {
    const next = touch(ctx, current);
    await save(ctx, sessions, index, next);
    return done(next, true, JSON.stringify(publicSession(next)), next.takenOver, null);
  }
  if (name === "view") {
    if (current.state !== "running") return done(current, false, "the desktop is stopped", false, null);
    const next = touch(ctx, current);
    await save(ctx, sessions, index, next);
    return done(next, true, "view ready", next.takenOver, null);
  }
  if (name === "takeover") {
    if (current.state !== "running") throw new MethodError("unavailable", "the desktop is stopped");
    const next = { ...touch(ctx, current), takenOver: true };
    await save(ctx, sessions, index, next);
    return done(next, true, "taken over", true, null);
  }
  if (name === "handback") {
    const next = { ...touch(ctx, current), takenOver: false };
    await save(ctx, sessions, index, next);
    return done(next, true, "handed back", false, null);
  }
  if (name === "record") return storeTask(ctx, current, args, sessions, index);
  if (current.state !== "running" || !LIVE.has(name)) throw new MethodError("unavailable", "the desktop is stopped");
  if (caller.kind === "bot" && desktopCallEffect(name, args) === "send") {
    throw new MethodError("confirmation_required", "This desktop action needs approval.");
  }
  if (current.backend === "mac") return runMacLive(ctx, current, name, args, sessions, index);
  if (name === "file_put" || name === "file_get") {
    const text = await copyFile(ctx, current, name, args);
    const next = withFallback(touch(ctx, current), name, args);
    await save(ctx, sessions, index, next);
    return done(next, true, text, false, null);
  }
  const plan = execPlan(current.container, name, args);
  const ran = await ctx.run("docker", plan.args, plan.stdin);
  const reply = parseReply(ran.stdout, ran.code);
  const media = await storeImage(ctx, reply.imageBase64);
  const text = name === "screenshot" ? `screenshot scale ${String(reply.scale ?? 1)}` : reply.text;
  const next = withFallback(touch(ctx, current), name, args);
  await save(ctx, sessions, index, next);
  return done(next, reply.ok, text, false, media);
}

async function runMacLive(
  ctx: DesktopContext,
  current: DesktopRecord,
  name: string,
  args: Record<string, unknown>,
  sessions: readonly DesktopRecord[],
  index: number,
): Promise<DesktopCallResult> {
  const reply = await runMacTool(ctx, name, args, current.bot);
  const media = await storeImage(ctx, reply.imageBase64);
  const text = name === "screenshot" && reply.ok ? `screenshot scale ${String(reply.scale ?? 1)}` : reply.text;
  const next = withFallback(touch(ctx, current), name, args);
  await save(ctx, sessions, index, next);
  return done(next, reply.ok, text, false, media);
}

function hostResult(host: { readonly ok: boolean; readonly text: string }): DesktopCallResult {
  return {
    ok: host.ok,
    text: host.text.length <= 100_000 ? host.text : host.text.slice(0, 100_000),
    approval: "clear",
    media: null,
    paused: false,
    viewPath: null,
  };
}

async function storeTask(
  ctx: DesktopContext,
  current: DesktopRecord,
  args: Record<string, unknown>,
  sessions: readonly DesktopRecord[],
  index: number,
): Promise<DesktopCallResult> {
  const task = typeof args["task"] === "string" ? args["task"] : "";
  const cost = args["costUsd"];
  if (task.length === 0 || typeof cost !== "number" || !Number.isFinite(cost) || cost < 0) {
    throw new MethodError("invalid_params", "record needs task, success, and costUsd");
  }
  const entry: TaskRecord = { task, success: args["success"] === true, costUsd: cost };
  const records = [...current.records, entry].slice(-100);
  const next = { ...touch(ctx, current), records };
  await save(ctx, sessions, index, next);
  return done(next, true, summaryText(records), next.takenOver, null);
}

async function copyFile(
  ctx: DesktopContext,
  current: DesktopRecord,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  const root = botFolder(ctx.dataDir, current.bot);
  const hostArg = typeof args["hostPath"] === "string" ? args["hostPath"] : "";
  const remoteArg = typeof args["containerPath"] === "string" ? args["containerPath"] : "";
  const host = hostPathInside(root, hostArg);
  const remote = containerPath(remoteArg);
  if (host === null || remote === null) throw new MethodError("invalid_params", "file path is outside the desktop");
  const spec = name === "file_put" ? ["cp", host, `${current.container}:${remote}`] : ["cp", `${current.container}:${remote}`, host];
  const copied = await ctx.run("docker", spec);
  if (copied.code !== 0) throw new MethodError("unavailable", "the file was not copied");
  return name === "file_put" ? remote : hostArg;
}

async function storeImage(ctx: DesktopContext, imageBase64: string | undefined): Promise<string | null> {
  if (imageBase64 === undefined || ctx.db === undefined) return null;
  try {
    const stored = await storeStream({
      db: ctx.db,
      dataDir: ctx.dataDir,
      body: Readable.from([Buffer.from(imageBase64, "base64")]),
      name: "desktop.png",
      type: "image/png",
      now: ctx.now().toISOString(),
    });
    return stored.id;
  } catch {
    return null;
  }
}

type ToolReply = {
  readonly ok: boolean;
  readonly text: string;
  readonly imageBase64?: string;
  readonly scale?: number;
};

function parseReply(stdout: string, code: number): ToolReply {
  try {
    const value = JSON.parse(stdout) as unknown;
    if (typeof value === "object" && value !== null) {
      const row = value as Record<string, unknown>;
      if (typeof row.text === "string") {
        return {
          ok: row.ok !== false && code === 0,
          text: row.text,
          ...(typeof row.imageBase64 === "string" ? { imageBase64: row.imageBase64 } : {}),
          ...(typeof row.scale === "number" ? { scale: row.scale } : {}),
        };
      }
    }
  } catch {
    return { ok: code === 0, text: stdout.slice(0, 20_000) };
  }
  return { ok: code === 0, text: stdout.slice(0, 20_000) };
}

function withFallback(record: DesktopRecord, name: string, args: Record<string, unknown>): DesktopRecord {
  if (!FALLBACK.has(name)) return record;
  const key = appKey(args);
  const count = record.fallback[key] ?? 0;
  return { ...record, fallback: { ...record.fallback, [key]: count + 1 } };
}

function appKey(args: Record<string, unknown>): string {
  const raw = args["app"];
  if (typeof raw !== "string") return "unknown";
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 64);
  return cleaned.length === 0 ? "unknown" : cleaned;
}

function touch(ctx: DesktopContext, record: DesktopRecord): DesktopRecord {
  return { ...record, lastUsedAt: ctx.now().toISOString() };
}

async function save(
  ctx: DesktopContext,
  sessions: readonly DesktopRecord[],
  index: number,
  record: DesktopRecord,
): Promise<void> {
  const next = sessions.slice();
  next[index] = record;
  await writeSessions(ctx.dataDir, next);
}

function done(
  record: DesktopRecord,
  ok: boolean,
  text: string,
  paused: boolean,
  media: string | null,
): DesktopCallResult {
  return {
    ok,
    text: text.length <= 100_000 ? text : text.slice(0, 100_000),
    approval: "clear",
    media,
    paused,
    viewPath: record.backend === "mac" ? null : viewPathFor(record),
  };
}

function argsOf(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}
