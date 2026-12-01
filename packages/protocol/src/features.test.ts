import { describe, expect, it } from "vitest";
import { FeatureMissingError, featureMissingText, supports } from "./features.js";
import { METHODS } from "./methods.js";
import { parse } from "./schema.js";

describe("features", () => {
  it("trusts a peer that does not list its features and checks one that does", () => {
    expect(supports(null, "vault.call")).toBe(true);
    expect(supports(["vault.call"], "vault.call")).toBe(true);
    expect(supports(["hello"], "vault.call")).toBe(false);
  });

  it("names the side to update in a fixed sentence", () => {
    expect(featureMissingText({ side: "server", feature: "vault.call" })).toBe(
      "This needs a newer Maru Server. Update Maru Server.",
    );
    expect(featureMissingText({ side: "app", feature: "x" })).toBe("This needs a newer Maru app. Update Maru.");
    const error = new FeatureMissingError({ side: "device", feature: "desktop.run", deviceName: "test-box" });
    expect(error.message).toBe("This needs a newer Maru on test-box. Update Maru there.");
    expect(error.missing.feature).toBe("desktop.run");
  });

  it("reads an app.version answer with and without feature lists", () => {
    const schema = METHODS["app.version"].result;
    expect(parse(schema, { version: "0.2.0", minDesktop: "0.1.0" }).ok).toBe(true);
    expect(parse(schema, { version: "0.2.0", minDesktop: "0.1.0", features: ["vault.call"], events: ["message"] }).ok).toBe(true);
    expect(parse(schema, { version: "0.2.0", minDesktop: "0.1.0", features: [""] }).ok).toBe(false);
  });
});
