import { execFileSync } from "node:child_process";
import { freemem, totalmem } from "node:os";

const CACHE_MS = 5_000;
const VM_STAT_TIMEOUT_MS = 1_000;
const AVAILABLE_PAGES = ["free", "inactive", "purgeable", "speculative"] as const;

let kept: { readonly at: number; readonly bytes: number } | null = null;

export function availableMemory(now = Date.now()): number {
  if (process.platform !== "darwin") return freemem();
  if (kept !== null && now >= kept.at && now - kept.at < CACHE_MS) return kept.bytes;
  const bytes = darwinAvailableMemory(readVmStat(), totalmem(), freemem());
  kept = { at: now, bytes };
  return bytes;
}

export function darwinAvailableMemory(vmStat: string | null, total: number, fallback: number): number {
  const parsed = vmStat === null ? null : parseVmStat(vmStat);
  if (parsed === null) return fallback;
  return Math.min(parsed, total);
}

export function parseVmStat(output: string): number | null {
  const pageSize = /page size of (\d+) bytes/.exec(output)?.[1];
  if (pageSize === undefined) return null;
  let pages = 0;
  for (const name of AVAILABLE_PAGES) {
    const count = new RegExp(`^Pages ${name}:\\s+(\\d+)\\.?\\s*$`, "m").exec(output)?.[1];
    if (count === undefined) return null;
    pages += Number(count);
  }
  return pages * Number(pageSize);
}

function readVmStat(): string | null {
  try {
    return execFileSync("vm_stat", { encoding: "utf8", timeout: VM_STAT_TIMEOUT_MS, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}
