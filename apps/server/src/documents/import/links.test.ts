import { describe, expect, it } from "vitest";
import { canonicalBody, resolveSourceLinks, sourceLink, unresolvedSourceLinks } from "./links.js";

describe("import links", () => {
  it("rewrites a known source id and leaves a broken target", () => {
    const map = new Map([["col-tasks", "document-tasks"]]);
    const source = sourceLink("Tasks", "col-tasks");
    const stored = "[Tasks](maru://document/document-tasks)";
    expect(resolveSourceLinks(source, map)).toBe(stored);
    expect(canonicalBody(`Ship.\n\n${source}`, map)).toBe(canonicalBody(`Ship.\n\n${stored}`, map));
    expect(resolveSourceLinks(sourceLink("Tasks", "col-tasks", "Top"), map)).toBe("[Tasks](maru://document/document-tasks#Top)");
    expect(unresolvedSourceLinks(sourceLink("Gone", "page-gone"))).toEqual([{ label: "Gone", target: "page-gone" }]);
  });
});
