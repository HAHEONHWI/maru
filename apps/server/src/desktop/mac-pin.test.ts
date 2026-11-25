import { describe, expect, it } from "vitest";
import { pinnedRelease } from "./mac-pin.js";

describe("agent-desktop pin", () => {
  it("reads the release from data.version and ignores the JSON envelope", () => {
    const pinned = pinnedRelease(JSON.stringify({ version: "2.6", data: { version: "1.3.1" } }));
    expect(pinned).toEqual({ release: "1.3.1", pinned: true });
    expect(pinnedRelease(JSON.stringify({ version: "2.6" }))).toEqual({ release: null, pinned: false });
  });

  it("accepts a plain line and refuses a different release", () => {
    expect(pinnedRelease("agent-desktop 1.3.1\n").pinned).toBe(true);
    expect(pinnedRelease(JSON.stringify({ data: { version: "9.9.9" } }))).toEqual({ release: "9.9.9", pinned: false });
  });
});
