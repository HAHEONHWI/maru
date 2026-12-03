import { boolean, integer, jsonValue, nullable, object, oneOf, string } from "./schema.js";
import { id, idempotencyKey as key } from "./model.js";

export const COMPUTER_PERMISSION_STATES = ["granted", "denied", "not_required", "unknown"] as const;
export const COMPUTER_TOOL_PATTERN = /^mac_[a-z_]+$/;

const permission = oneOf(COMPUTER_PERMISSION_STATES);

export const computerStatus = object({
  installed: boolean,
  version: nullable(string({ min: 1, max: 80 })),
  pinned: boolean,
  accessibility: permission,
  screenRecording: permission,
  idleSeconds: nullable(integer({ min: 0 })),
});

const grantResult = object({ ok: boolean, text: string({ max: 2000 }) });

export const COMPUTER_DEVICE_REQUESTS = {
  "computer.status": {
    params: object({}),
    part: object({}),
    result: computerStatus,
  },
  "computer.grant": {
    params: object({}),
    part: object({}),
    result: grantResult,
  },
  "computer.call": {
    params: object({ tool: string({ min: 1, max: 64, pattern: COMPUTER_TOOL_PATTERN }) }, { arguments: jsonValue }),
    part: object({ data: string({ min: 1, max: 699_052 }) }),
    result: object({ ok: boolean, text: string({ max: 100_000 }), image: nullable(oneOf(["image/png"])) }),
  },
};

export const COMPUTER_METHODS = {
  "computer.status": {
    params: object({ device: id }),
    result: object({
      device: id,
      installed: boolean,
      version: nullable(string({ min: 1, max: 80 })),
      pinned: boolean,
      accessibility: permission,
      screenRecording: permission,
      reason: nullable(string({ max: 2000 })),
    }),
  },
  "computer.grant": {
    params: object({ device: id, key }),
    result: grantResult,
  },
};
