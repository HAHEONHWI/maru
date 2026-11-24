import { describe, expect, it } from "vitest";
import { contentKey } from "./duplicates.js";

describe("import content key", () => {
  it("treats title, body, and properties as one identity", () => {
    expect(contentKey("Plan", "Ship the documents.", "{}")).toBe("Plan\nShip the documents.\n{}");
    expect(contentKey("Plan", "Ship the documents.", "{}")).not.toBe(contentKey("Plan", "A different plan.", "{}"));
    expect(contentKey("Plan", "Ship the documents.", "{}")).not.toBe(contentKey("Plan", "Ship the documents.", "{\"status\":\"open\"}"));
  });
});
