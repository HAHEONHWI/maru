import { describe, expect, it } from "vitest";
import { usageTarget, type UsageDevice, type UsageInstall } from "./place.js";

const primary: UsageDevice = { id: "dev-primary", name: "primary", kind: "primary", sshAlias: null };
const gpu: UsageDevice = { id: "dev-gpu", name: "gpu", kind: "ssh", sshAlias: "test-box" };
const other: UsageDevice = { id: "dev-other", name: "other", kind: "ssh", sshAlias: "test-other" };
const joined: UsageDevice = { id: "dev-joined", name: "joined", kind: "joined", sshAlias: null };

function install(deviceId: string, signedIn: boolean | null, name = "grok"): UsageInstall {
  return { deviceId, name, signedIn };
}

describe("usageTarget", () => {
  it("reads the primary directly when detection has not run", () => {
    expect(usageTarget("grok", primary.id, [primary, gpu], [])).toEqual({ kind: "local" });
  });

  it("says an agent is missing when other agents were detected", () => {
    expect(usageTarget("grok", primary.id, [primary], [install(primary.id, true, "claude")])).toEqual({ kind: "missing" });
  });

  it("prefers a signed-in primary, then a signed-in ssh device, and still tries an unknown sign-in", () => {
    const devices = [primary, gpu, other];
    const installs = [install(other.id, true), install(gpu.id, null), install(primary.id, true)];
    expect(usageTarget("grok", primary.id, devices, installs)).toEqual({
      kind: "seats",
      seats: [
        { id: primary.id, name: "primary", kind: "primary", sshAlias: null },
        { id: other.id, name: "other", kind: "ssh", sshAlias: "test-other" },
        { id: gpu.id, name: "gpu", kind: "ssh", sshAlias: "test-box" },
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
  });

  it("names a joined device that cannot run a usage read", () => {
    expect(usageTarget("grok", primary.id, [joined], [install(joined.id, true)])).toEqual({
      kind: "unreachable",
      device: "joined",
    });
  });
});
