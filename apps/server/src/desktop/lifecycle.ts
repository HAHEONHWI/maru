import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { MethodError } from "../protocol/errors.js";
import { botFolder } from "../permissions/paths.js";
import { containerName, volumeName } from "./names.js";
import { IDLE_DEFAULT_MINUTES, parsePublishedPort, runArgs, VIEW_CONTAINER_PORT } from "./plan.js";
import {
  freshToken,
  isHostless,
  publicSession,
  readSessions,
  withSessions,
  writeSessions,
  type DesktopContext,
  type DesktopRecord,
  type PublicDesktop,
} from "./session.js";

export type StartInput = {
  readonly bot: string;
  readonly device?: string | null;
  readonly network?: "open" | "restricted";
  readonly idleMinutes?: number;
};

const SHARE = "desktop-share";

export async function listDesktops(ctx: DesktopContext): Promise<{ sessions: PublicDesktop[] }> {
  const sessions = await readSessions(ctx.dataDir);
  return { sessions: sessions.map(publicSession) };
}

export async function startDesktop(ctx: DesktopContext, input: StartInput): Promise<PublicDesktop> {
  const share = join(botFolder(ctx.dataDir, input.bot), SHARE);
  await mkdir(share, { recursive: true, mode: 0o700 });
  return withSessions(async () => {
    const sessions = await readSessions(ctx.dataDir);
    const index = sessions.findIndex((session) => session.bot === input.bot);
    const existing = index >= 0 ? sessions[index] : undefined;
    const network = input.network ?? existing?.network ?? "open";
    const idleMinutes = input.idleMinutes ?? existing?.idleMinutes ?? IDLE_DEFAULT_MINUTES;
    const device = input.device === undefined ? (existing?.device ?? null) : input.device;
    const container = existing?.container ?? containerName(input.bot);
    await ensureVolume(ctx, input.bot);
    if (existing !== undefined && existing.state === "running") {
      const record: DesktopRecord = { ...existing, network, idleMinutes, device, lastUsedAt: stamp(ctx) };
      const next = sessions.slice();
      next[index] = record;
      await writeSessions(ctx.dataDir, next);
      return publicSession(record);
    }
    if (existing !== undefined) {
      const started = await ctx.run("docker", ["start", container]);
      if (started.code !== 0) await createContainer(ctx, input.bot, share, network);
    } else {
      await createContainer(ctx, input.bot, share, network);
    }
    const published = await ctx.run("docker", ["port", container, VIEW_CONTAINER_PORT]);
    const viewPort = parsePublishedPort(published.stdout);
    if (viewPort === null) throw new MethodError("unavailable", "the desktop view port was not published on loopback");
    const now = stamp(ctx);
    const record: DesktopRecord = {
      bot: input.bot,
      device,
      state: "running",
      container,
      takenOver: false,
      network,
      idleMinutes,
      startedAt: existing?.startedAt ?? now,
      lastUsedAt: now,
      viewHost: "127.0.0.1",
      viewPort,
      viewToken: freshToken(),
      fallback: existing?.fallback ?? {},
      records: existing?.records ?? [],
    };
    const next = sessions.slice();
    if (index >= 0) next[index] = record;
    else next.push(record);
    await writeSessions(ctx.dataDir, next);
    return publicSession(record);
  });
}

export async function stopDesktop(ctx: DesktopContext, bot: string): Promise<PublicDesktop> {
  const remote: DesktopRecord[] = [];
  const stopped = await withSessions(async () => {
    const sessions = await readSessions(ctx.dataDir);
    const index = sessions.findIndex((session) => session.bot === bot);
    const existing = index >= 0 ? sessions[index] : undefined;
    if (existing === undefined) throw new MethodError("not_found", "no desktop for that bot");
    if (existing.state === "stopped") return publicSession(existing);
    if (isHostless(existing)) remote.push(existing);
    else {
      const ended = await ctx.run("docker", ["stop", existing.container]);
      if (ended.code !== 0) throw new MethodError("unavailable", "the desktop container did not stop");
    }
    const record: DesktopRecord = { ...existing, state: "stopped", takenOver: false };
    const next = sessions.slice();
    next[index] = record;
    await writeSessions(ctx.dataDir, next);
    return publicSession(record);
  });
  for (const record of remote) await stopRemote(ctx, record, false);
  return stopped;
}

export async function removeDesktop(ctx: DesktopContext, bot: string): Promise<void> {
  const removed = await withSessions(async () => {
    const sessions = await readSessions(ctx.dataDir);
    const existing = sessions.find((session) => session.bot === bot);
    if (existing === undefined) throw new MethodError("not_found", "no desktop for that bot");
    if (!isHostless(existing)) {
      const gone = await ctx.run("docker", ["rm", "-f", existing.container]);
      if (gone.code !== 0 && !gone.stderr.includes("No such")) {
        throw new MethodError("unavailable", "the desktop container did not go away");
      }
    }
    await writeSessions(
      ctx.dataDir,
      sessions.filter((session) => session.bot !== bot),
    );
    return existing;
  });
  await stopRemote(ctx, removed, true);
}

export async function stopIdleDesktops(ctx: DesktopContext): Promise<number> {
  return withSessions(async () => {
    const sessions = await readSessions(ctx.dataDir);
    const now = ctx.now().getTime();
    let stopped = 0;
    const next: DesktopRecord[] = [];
    for (const session of sessions) {
      if (session.state !== "running" || session.takenOver) {
        next.push(session);
        continue;
      }
      const used = Date.parse(session.lastUsedAt);
      if (!Number.isFinite(used) || now - used < session.idleMinutes * 60_000) {
        next.push(session);
        continue;
      }
      if (isHostless(session)) {
        await stopRemote(ctx, session, false);
        stopped += 1;
        next.push({ ...session, state: "stopped", takenOver: false });
        continue;
      }
      const result = await ctx.run("docker", ["stop", session.container]);
      if (result.code !== 0) {
        next.push(session);
        continue;
      }
      stopped += 1;
      next.push({ ...session, state: "stopped", takenOver: false });
    }
    if (stopped > 0) await writeSessions(ctx.dataDir, next);
    return stopped;
  });
}

export function startDesktopIdleLoop(ctx: DesktopContext, intervalMs = 60_000): () => void {
  const timer = setInterval(() => {
    void stopIdleDesktops(ctx).catch(() => undefined);
  }, intervalMs);
  timer.unref();
  return () => {
    clearInterval(timer);
  };
}

/**
 * Tells the joined device to stop its side, after the sessions lock is released: the answer crosses the link.
 * A device that is offline keeps its session until it is asked again.
 */
async function stopRemote(ctx: DesktopContext, record: DesktopRecord, remove: boolean): Promise<void> {
  if (record.backend !== "remote" || record.device === null) return;
  await ctx.remote?.stop(record.device, record.bot, remove).catch(() => undefined);
}

async function ensureVolume(ctx: DesktopContext, bot: string): Promise<string> {
  const name = volumeName(bot);
  const created = await ctx.run("docker", ["volume", "create", name]);
  if (created.code !== 0 && !created.stderr.includes("already exists")) {
    throw new MethodError("unavailable", "the desktop volume was not created");
  }
  return name;
}

async function createContainer(ctx: DesktopContext, bot: string, share: string, network: "open" | "restricted"): Promise<void> {
  const created = await ctx.run("docker", runArgs({ botId: bot, shareHost: share, network }));
  if (created.code !== 0) throw new MethodError("unavailable", "the desktop container did not start");
}

function stamp(ctx: DesktopContext): string {
  return ctx.now().toISOString();
}
