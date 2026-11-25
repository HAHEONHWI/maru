import type { Params, Result } from "@chaeyn/maru-protocol";
import type { Caller, Services } from "../protocol/dispatch.js";
import { callDesktop } from "./call.js";
import { listDesktops, removeDesktop, startDesktop, stopDesktop } from "./lifecycle.js";
import { startMacDesktop } from "./mac-lifecycle.js";
import { spawnRunner, type CommandRunner } from "./runner.js";
import type { DesktopContext } from "./session.js";

export function desktopContext(
  services: Pick<Services, "dataDir" | "now" | "db"> & { readonly desktopRun?: CommandRunner; readonly platform?: NodeJS.Platform },
): DesktopContext {
  return {
    dataDir: services.dataDir,
    now: services.now,
    db: services.db,
    run: services.desktopRun ?? spawnRunner,
    ...(services.platform === undefined ? {} : { platform: services.platform }),
  };
}

export function listDesktopSessions(services: Services): Promise<Result<"desktop.list">> {
  return listDesktops(desktopContext(services));
}

export function startDesktopSession(services: Services, params: Params<"desktop.start">): Promise<Result<"desktop.start">> {
  const ctx = desktopContext(services);
  const input = {
    bot: params.bot,
    ...(params.device === undefined ? {} : { device: params.device }),
    ...(params.network === undefined ? {} : { network: params.network }),
    ...(params.idleMinutes === undefined ? {} : { idleMinutes: params.idleMinutes }),
  };
  if ((services.platform ?? process.platform) === "darwin") return startMacDesktop(ctx, input);
  return startDesktop(ctx, input);
}

export function stopDesktopSession(services: Services, params: Params<"desktop.stop">): Promise<Result<"desktop.stop">> {
  return stopDesktop(desktopContext(services), params.bot);
}

export async function removeDesktopSession(services: Services, params: Params<"desktop.remove">): Promise<Record<string, never>> {
  await removeDesktop(desktopContext(services), params.bot);
  return {};
}

export function callDesktopSession(
  services: Services,
  caller: Caller,
  params: Params<"desktop.call">,
): Promise<Result<"desktop.call">> {
  return callDesktop(desktopContext(services), caller, {
    bot: params.bot,
    name: params.name,
    ...(params.arguments === undefined ? {} : { arguments: params.arguments }),
  });
}
