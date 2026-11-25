import { describe, expect, it } from "vitest";
import { serverVersion } from "./version.js";

describe("serverVersion", () => {
  it("reads the shared release version", () => {
    expect(serverVersion()).toBe("0.1.0");
  });
});
