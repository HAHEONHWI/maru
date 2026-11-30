import { findOnDevice, readOnDevice, type WorkWorld } from "../devices/work.js";
import { pullChunk, pushChunk } from "../devices/transfer.js";
import type { DeviceRequestHandlers } from "./requests.js";

export function deviceWorkHandlers(world: WorkWorld): DeviceRequestHandlers {
  return {
    "device.find": (params) => findOnDevice(params, world),
    "device.read": (params) => readOnDevice(params, world),
    "device.pull": (params) => pullChunk(params, world),
    "device.push": (params) => pushChunk(params, world),
  };
}
