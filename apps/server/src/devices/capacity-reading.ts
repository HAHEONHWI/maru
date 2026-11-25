import { availableParallelism, freemem, loadavg, totalmem } from "node:os";
import type { DeviceCapacity } from "@chaeyn/maru-protocol";

// Kept apart from capacity.ts so `maru device` can read and print capacity without loading the database code.

const BYTES_PER_GIGABYTE = 1024 ** 3;

export type CapacityReading = Omit<DeviceCapacity, "reportedAt">;

export function readLocalCapacity(workers: number): CapacityReading {
  return {
    cores: Math.max(1, availableParallelism()),
    load: Math.max(0, loadavg()[0] ?? 0),
    totalMemory: totalmem(),
    freeMemory: freemem(),
    workers,
  };
}

export function describeCapacity(reading: CapacityReading): string {
  const cores =
    reading.cores === 1 ? "1 core" : `${String(reading.cores)} cores`;
  const workers =
    reading.workers === 1 ? "1 worker" : `${String(reading.workers)} workers`;
  return `${cores}  load ${reading.load.toFixed(2)}  free ${gigabytes(reading.freeMemory)} of ${gigabytes(reading.totalMemory)} GB  ${workers}`;
}

function gigabytes(bytes: number): string {
  return (bytes / BYTES_PER_GIGABYTE).toFixed(1);
}
