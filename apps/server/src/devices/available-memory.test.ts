import { describe, expect, it } from "vitest";
import { placeWorker, type PlaceDevice } from "../workers/place.js";
import { darwinAvailableMemory, parseVmStat } from "./available-memory.js";

const GIB = 1024 ** 3;
const PAGE = 16_384;
const TOTAL = 16 * GIB;
const FALLBACK = 200 * 1024 ** 2;

const VM_STAT = [
  "Mach Virtual Memory Statistics: (page size of 16384 bytes)",
  "Pages free:                               12800.",
  "Pages active:                            301000.",
  "Pages inactive:                          480000.",
  "Pages speculative:                        30000.",
  "Pages throttled:                              0.",
  "Pages wired down:                        150000.",
  "Pages purgeable:                          20000.",
  '"Translation faults":                 912345678.',
  "Pages copy-on-write:                   12345678.",
  "Pages zero filled:                    456789012.",
  "Pages reactivated:                      1234567.",
  "Pages purged:                            234567.",
  "File-backed pages:                       250000.",
  "Anonymous pages:                         561000.",
  "Pages stored in compressor:              200000.",
  "Pages occupied by compressor:             70000.",
  "Decompressions:                         3456789.",
  "Compressions:                           4567890.",
  "Pageins:                                5678901.",
  "Pageouts:                                 12345.",
  "Swapins:                                      0.",
  "Swapouts:                                     0.",
  "",
].join("\n");

const AVAILABLE = (12_800 + 480_000 + 20_000 + 30_000) * PAGE;

describe("available memory", () => {
  it("adds free, inactive, purgeable, and speculative pages from vm_stat", () => {
    expect(parseVmStat(VM_STAT)).toBe(AVAILABLE);
    expect(darwinAvailableMemory(VM_STAT, TOTAL, FALLBACK)).toBe(AVAILABLE);
  });

  it("never reports more than the total memory", () => {
    expect(darwinAvailableMemory(VM_STAT, GIB, FALLBACK)).toBe(GIB);
  });

  it.each([
    { name: "no output", output: null },
    { name: "an empty answer", output: "" },
    { name: "no page size", output: VM_STAT.replace("page size of 16384 bytes", "page size unknown") },
    { name: "a missing count", output: VM_STAT.replace(/^Pages inactive:.*$/m, "") },
    { name: "a count that is not a number", output: VM_STAT.replace("480000.", "lots.") },
  ])("falls back to the given free memory on $name", ({ output }) => {
    if (output !== null) expect(parseVmStat(output)).toBeNull();
    expect(darwinAvailableMemory(output, TOTAL, FALLBACK)).toBe(FALLBACK);
  });

  it("places a Worker on a Mac whose memory is mostly inactive", () => {
    const freePagesOnly = 12_800 * PAGE;
    const mac = (freeMemory: number): PlaceDevice => ({ id: "test-mac", primary: false, problem: null, freeMemory });
    const input = (device: PlaceDevice) => ({
      devices: [{ id: "primary", primary: true, problem: null, freeMemory: null }, device],
      folder: "/work/app",
      jobDevice: "test-mac",
      workspacePins: [],
      botPin: null,
      botChoice: null,
      defaultDevice: null,
      memoryFloor: 2 * GIB,
    });
    const refused = placeWorker(input(mac(freePagesOnly)));
    expect(refused.placed).toBe(false);
    expect(refused.reason).toContain("too little free memory");
    expect(placeWorker(input(mac(darwinAvailableMemory(VM_STAT, TOTAL, FALLBACK))))).toEqual({
      placed: true,
      device: "test-mac",
      reason: "pinned for this job",
    });
  });
});
