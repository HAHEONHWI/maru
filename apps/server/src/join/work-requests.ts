import { findOnDevice, readOnDevice, type WorkWorld } from "../devices/work.js";
import type { DeviceRequestHandlers } from "./requests.js";

/** What a joined device does when the primary asks it to look at its files (spec 0027 §2.9). */
export function deviceWorkHandlers(world: WorkWorld): DeviceRequestHandlers {
  return {
    "device.find": (params) => findOnDevice(params, world),
    "device.read": (params) => readOnDevice(params, world),
  };
}
