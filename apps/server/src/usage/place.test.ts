import { describe, expect, it } from "vitest";
import { usageTarget, type UsageDevice, type UsageInstall } from "./place.js";

const primary: UsageDevice = { id: "dev-primary", name: "primary", kind: "primary", sshAlias: null };
const gpu: UsageDevice = { id: "dev-gpu", name: "gpu", kind: "ssh", sshAlias: "test-box" };
const other: UsageDevice = { id: "dev-other", name: "other", kind: "ssh", sshAlias: "test-other" };
const joined: UsageDevice = { id: "dev-joined", name: "joined", kind: "joined", sshAlias: null };

function install(
  deviceId: string,
  signedIn: boolean | null,
  name = "grok",
  identity: string | null = null,
  connected = true,
): UsageInstall {
  return { deviceId, name, signedIn, connected, identity };
}

describe("usageTarget", () => {
  it("reads the primary directly when detection has not run", () => {
    expect(usageTarget("grok", primary.id, [primary, gpu], [])).toEqual({ kind: "local" });
  });

  it("says an agent is missing when other agents were detected", () => {
    expect(usageTarget("grok", primary.id, [primary], [install(primary.id, true, "claude")])).toEqual({ kind: "missing" });
  });

  it("reads every seat, primary first then paired order, and still tries an unknown sign-in", () => {
    const devices = [primary, gpu, other, joined];
    const installs = [
      install(other.id, true),
      install(joined.id, true, "grok", "person@example.com"),
      install(gpu.id, null),
      install(primary.id, true),
    ];
    expect(usageTarget("grok", primary.id, devices, installs)).toEqual({
      kind: "seats",
      seats: [
        { id: primary.id, name: "primary", kind: "primary", sshAlias: null, identity: null },
        { id: gpu.id, name: "gpu", kind: "ssh", sshAlias: "test-box", identity: null },
        { id: other.id, name: "other", kind: "ssh", sshAlias: "test-other", identity: null },
        { id: joined.id, name: "joined", kind: "joined", sshAlias: null, identity: "person@example.com" },
      ],
    });
  });

  it("keeps pair order for two ssh devices with the same sign-in", () => {
    const target = usageTarget("grok", primary.id, [gpu, other], [install(other.id, true), install(gpu.id, true)]);
    expect(target).toMatchObject({ kind: "seats", seats: [{ id: gpu.id }, { id: other.id }] });
  });

  it("does not read a signed-out install", () => {
    expect(usageTarget("grok", primary.id, [primary, gpu], [install(primary.id, false)])).toEqual({
      kind: "unsigned",
      device: "primary",
    });
    expect(usageTarget("grok", primary.id, [primary, gpu], [install(primary.id, false), install(gpu.id, true)])).toMatchObject({
      kind: "seats",
      seats: [{ id: gpu.id }],
    });
  });

  it("leaves out an agent that is not connected, and hides the agent when no device has it connected", () => {
    const installs = [install(primary.id, true, "grok", null, false), install(gpu.id, true)];
    expect(usageTarget("grok", primary.id, [primary, gpu], installs)).toEqual({
      kind: "seats",
      seats: [{ id: gpu.id, name: "gpu", kind: "ssh", sshAlias: "test-box", identity: null }],
    });
    const signedOut = [install(primary.id, true, "grok", null, false), install(gpu.id, true, "claude")];
    expect(usageTarget("grok", primary.id, [primary, gpu], signedOut)).toEqual({ kind: "hidden" });
  });

  it("shows no row for a joined device that still has a CLI login once the engine is disconnected everywhere", () => {
    const removed = [install(primary.id, false, "grok", null, false), install(joined.id, true, "grok", null, false)];
    expect(usageTarget("grok", primary.id, [primary, joined], removed)).toEqual({ kind: "hidden" });
  });
});
