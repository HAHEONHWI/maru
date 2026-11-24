import { describe, expect, it } from "vitest";
import { contentKey } from "./duplicates.js";

describe("import content key", () => {
  it("treats title, body, and properties as one identity", () => {
    expect(contentKey("Plan", "Ship the notes.", "{}")).toBe("Plan\nShip the notes.\n{}");
    expect(contentKey("Plan", "Ship the notes.", "{}")).not.toBe(contentKey("Plan", "A different plan.", "{}"));
    expect(contentKey("Plan", "Ship the notes.", "{}")).not.toBe(contentKey("Plan", "Ship the notes.", "{\"status\":\"open\"}"));
  });
});
