import { describe, expect, it } from "vitest";
import { convert, WITHHELD } from "./convert.js";
import { parseExport } from "./export.js";
import { syntheticExport } from "./fixture.test-util.js";
import { materialize } from "./index.js";
import { render } from "./render.js";

describe("materialize", () => {
  it("returns the files the CLI would write and keeps the full instruction", () => {
    const files = Object.entries(syntheticExport()).map(([file, raw]) => parseExport(file, raw));
    const conversion = convert(files);
    const rendered = render(conversion);
    const result = materialize(files);
    expect(result.conversion.counts).toEqual(conversion.counts);
    expect([...result.files.entries()]).toEqual([...rendered.entries()]);
    const brief = result.conversion.routines.find((routine) => routine.name === "Morning brief");
    expect(brief?.instruction).toBe("Send the morning brief. Include calendar.");
    expect(brief?.prompt).toBe("Send the morning brief.");
    const hook = result.conversion.routines.find((routine) => routine.name === "Hook");
    expect(hook?.instruction).toBeNull();
    expect(hook?.prompt).toBeNull();
    expect(result.conversion.routines.some((routine) => routine.name === WITHHELD)).toBe(true);
  });
});