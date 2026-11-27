import { array, boolean, integer, object, string } from "./schema.js";
import { id } from "./model.js";

export const DEVICE_TEXT_MAX = 60_000;
export const DEVICE_READ_MAX_BYTES = 262_144;
export const DEVICE_FIND_MAX = 500;
export const DEVICE_WAIT_MAX_SECONDS = 600;

const path = string({ min: 1, max: 4096 });

const findFields = { glob: string({ min: 1, max: 1024 }) };
const findOptions = { limit: integer({ min: 1, max: DEVICE_FIND_MAX }) };
const readFields = { path };
const readOptions = { maxBytes: integer({ min: 1, max: DEVICE_READ_MAX_BYTES }) };
const waitOptions = { waitSeconds: integer({ min: 1, max: DEVICE_WAIT_MAX_SECONDS }) };

export const deviceFindResult = object({ paths: array(path, { max: DEVICE_FIND_MAX }), truncated: boolean });
export const deviceReadResult = object({ text: string({ max: DEVICE_TEXT_MAX }), bytes: integer({ min: 0 }), truncated: boolean });

export const DEVICE_WORK_REQUESTS = {
  "device.find": { params: object(findFields, findOptions), part: object({}), result: deviceFindResult },
  "device.read": { params: object(readFields, readOptions), part: object({}), result: deviceReadResult },
} as const;

export const DEVICE_WORK_METHODS = {
  "device.find": { params: object({ device: id, ...findFields }, { ...findOptions, ...waitOptions }), result: deviceFindResult },
  "device.read": { params: object({ device: id, ...readFields }, { ...readOptions, ...waitOptions }), result: deviceReadResult },
} as const;
