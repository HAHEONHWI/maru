import { createHash, createPublicKey, verify } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createFileDeviceStore, deriveDeviceId, signDevicePayload } from "./node.js";

const dirs: string[] = [];
const freshDir = () => {
  const root = mkdtempSync(join(tmpdir(), "maru-bridge-"));
  dirs.push(root);
  return join(root, "maru", "openclaw");
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const mode = (path: string) => statSync(path).mode & 0o777;

describe("file device store", () => {
  it("creates an Ed25519 identity with private file permissions", () => {
    const dir = freshDir();
    const identity = createFileDeviceStore(dir).identity();
    expect(mode(dir)).toBe(0o700);
    expect(mode(join(dir, "identity.json"))).toBe(0o600);
    expect(createPublicKey(identity.publicKeyPem).asymmetricKeyType).toBe("ed25519");
  });

  it("derives the device id as sha256 of the raw public key", () => {
    const identity = createFileDeviceStore(freshDir()).identity();
    const der = createPublicKey(identity.publicKeyPem).export({ type: "spki", format: "der" });
    const raw = der.subarray(der.length - 32);
    expect(identity.deviceId).toBe(createHash("sha256").update(raw).digest("hex"));
    expect(deriveDeviceId(identity.publicKeyPem)).toBe(identity.deviceId);
  });

  it("returns the same identity after a reload", () => {
    const dir = freshDir();
    const first = createFileDeviceStore(dir).identity();
    expect(createFileDeviceStore(dir).identity()).toEqual(first);
  });

  it("signs payloads that verify against the public key", () => {
    const identity = createFileDeviceStore(freshDir()).identity();
    const signature = signDevicePayload(identity.privateKeyPem, "v3|payload");
    expect(
      verify(null, Buffer.from("v3|payload"), identity.publicKeyPem, Buffer.from(signature, "base64url")),
    ).toBe(true);
  });

  it("stores, reloads, and clears device tokens per device and role in a 0600 file", () => {
    const dir = freshDir();
    const { hostDeps } = createFileDeviceStore(dir);
    hostDeps.storeDeviceAuthToken?.({ deviceId: "d1", role: "operator", token: "tok-1", scopes: ["operator.read"] });
    expect(mode(join(dir, "device-auth.json"))).toBe(0o600);
    const reloaded = createFileDeviceStore(dir).hostDeps;
    expect(reloaded.loadDeviceAuthToken?.({ deviceId: "d1", role: "operator" })).toEqual({
      token: "tok-1",
      scopes: ["operator.read"],
    });
    expect(reloaded.loadDeviceAuthToken?.({ deviceId: "d1", role: "node" })).toBeNull();
    reloaded.clearDeviceAuthToken?.({ deviceId: "d1", role: "operator" });
    expect(reloaded.loadDeviceAuthToken?.({ deviceId: "d1", role: "operator" })).toBeNull();
  });

  it("skips a conditional store or clear when the expected token is stale", () => {
    const dir = freshDir();
    const { hostDeps } = createFileDeviceStore(dir);
    hostDeps.storeDeviceAuthToken?.({ deviceId: "d1", role: "operator", token: "tok-1", scopes: [] });
    hostDeps.storeDeviceAuthToken?.({
      deviceId: "d1",
      role: "operator",
      token: "tok-2",
      scopes: [],
      expectedToken: "something-else",
    });
    hostDeps.clearDeviceAuthToken?.({ deviceId: "d1", role: "operator", expectedToken: "tok-0" });
    expect(hostDeps.loadDeviceAuthToken?.({ deviceId: "d1", role: "operator" })).toMatchObject({
      token: "tok-1",
    });
    expect(readFileSync(join(dir, "device-auth.json"), "utf8")).not.toContain("tok-2");
  });
});
