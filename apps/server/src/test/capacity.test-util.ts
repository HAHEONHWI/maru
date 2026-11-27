import type {
  CapacityProbe,
  CapacityReading,
  SshReading,
} from "../devices/capacity.js";

const ROOMY: SshReading = {
  cores: 4,
  load: 0,
  totalMemory: 64 * 1024 ** 3,
  freeMemory: 32 * 1024 ** 3,
};

export const roomyProbe: CapacityProbe = () => Promise.resolve(ROOMY);

export function roomyReading(workers: number): CapacityReading {
  return { ...ROOMY, workers };
}
