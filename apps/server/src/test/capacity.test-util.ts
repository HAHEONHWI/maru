import type {
  CapacityProbe,
  CapacityReading,
  SshReading,
} from "../devices/capacity.js";

// Placement drops a device below an engine's memory floor, so tests report fixed room instead of the machine's real free memory.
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
