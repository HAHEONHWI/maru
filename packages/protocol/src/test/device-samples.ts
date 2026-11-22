import type { DeviceParams, DevicePart, DeviceRequestName, DeviceResult } from "../device-requests.js";

type DeviceRequestSamples = {
  readonly [N in DeviceRequestName]: {
    readonly params: readonly DeviceParams<N>[];
    readonly part: readonly DevicePart<N>[];
    readonly result: readonly DeviceResult<N>[];
  };
};

export const DEVICE_REQUEST_SAMPLES: DeviceRequestSamples = {
  "device.ping": {
    params: [{}, { count: 2 }],
    part: [{ index: 0 }],
    result: [{ device: "dev-1", time: "2026-01-02T03:04:05.000Z" }],
  },
};
