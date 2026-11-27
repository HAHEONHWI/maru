import { findOnDevice, readOnDevice, type WorkWorld } from "../devices/work.js";
import type { DeviceRequestHandlers } from "./requests.js";

export function deviceWorkHandlers(world: WorkWorld): DeviceRequestHandlers {
  return {
    "device.find": (params) => findOnDevice(params, world),
    "device.read": (params) => readOnDevice(params, world),
  };
}
