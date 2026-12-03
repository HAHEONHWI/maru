import type { Params, Result } from "@chaeyn/maru-protocol";
import { readDevice } from "../devices/devices.js";
import { deviceAsks } from "../join/ask.js";
import { MethodError } from "../protocol/errors.js";
import type { Services } from "../protocol/dispatch.js";
import { createMacComputer } from "./device.js";
import { computerStatusOf, grantComputer, type MacRoute } from "./route.js";

export function computerRoute(services: Pick<Services, "db" | "desktopRun" | "platform">): MacRoute {
  const platform = services.platform ?? process.platform;
  return {
    db: () => services.db,
    asks: () => deviceAsks(services.db),
    local: platform === "darwin" ? createMacComputer({ platform, ...(services.desktopRun === undefined ? {} : { run: services.desktopRun }) }) : null,
  };
}

export async function computerStatus(services: Services, params: Params<"computer.status">): Promise<Result<"computer.status">> {
  requireDevice(services, params.device);
  const status = await computerStatusOf(computerRoute(services), params.device);
  return {
    device: params.device,
    installed: status.installed,
    version: status.version,
    pinned: status.pinned,
    accessibility: status.accessibility,
    screenRecording: status.screenRecording,
    reason: status.reason,
  };
}

export function computerGrant(services: Services, params: Params<"computer.grant">): Promise<Result<"computer.grant">> {
  requireDevice(services, params.device);
  return grantComputer(computerRoute(services), params.device);
}

function requireDevice(services: Pick<Services, "db">, id: string): void {
  const device = readDevice(services.db, id);
  if (device === null) throw new MethodError("not_found", `no device ${id}`);
  if (device.revoked) throw new MethodError("conflict", `device ${id} is revoked`);
}
