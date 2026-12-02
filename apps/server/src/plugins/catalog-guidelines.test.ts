import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadCatalog, shippedCatalogRoot } from "./catalog.js";
import { guidelineHash, SHIPPED_GUIDELINES } from "./catalog-guidelines.js";
import { readPlugin } from "./read.js";

beforeEach(() => {
  vi.stubEnv("MARU_GOOGLE_MCP", "1");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("shipped catalog guidelines", () => {
  it("records the hash of every catalog connector's guideline", () => {
    const root = shippedCatalogRoot();
    if (root === null) throw new Error("shipped catalog missing");
    const missing: string[] = [];
    for (const entry of loadCatalog(root)) {
      for (const connector of readPlugin(entry.dir).connectors) {
        const hash = guidelineHash(connector.guidelines);
        if (!(SHIPPED_GUIDELINES[connector.id] ?? []).includes(hash)) missing.push(`${connector.id}: ${hash}`);
      }
    }
    expect(missing, "add these to SHIPPED_GUIDELINES in catalog-guidelines.ts and keep the earlier ones").toEqual([]);
  });
});
