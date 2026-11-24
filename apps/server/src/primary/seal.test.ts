import { describe, expect, it } from "vitest";
import {
  moveKeyFromPem,
  moveKeyToPem,
  newMoveKey,
  openEntries,
  sealEntries,
} from "./seal.js";

const ENTRIES = new Map([
  ["acct-key", "test-api-key"],
  ["hook:hook-1", "test-hook-secret"],
]);

describe("sealed secrets for a move", () => {
  it("opens with the target's key for the same move", () => {
    const target = newMoveKey();
    const { blob, publicKey } = sealEntries(
      ENTRIES,
      target.publicKey,
      "move-1",
    );
    expect(blob.includes("test-api-key")).toBe(false);
    expect(openEntries(blob, publicKey, target.privateKey, "move-1")).toEqual(
      ENTRIES,
    );
  });

  it("keeps the target's key across a PEM file", () => {
    const target = newMoveKey();
    const read = moveKeyFromPem(moveKeyToPem(target.privateKey));
    expect(read.publicKey).toBe(target.publicKey);
    const { blob, publicKey } = sealEntries(ENTRIES, read.publicKey, "move-1");
    expect(openEntries(blob, publicKey, read.privateKey, "move-1")).toEqual(
      ENTRIES,
    );
  });

  it("refuses another move, another key, and a changed blob", () => {
    const target = newMoveKey();
    const { blob, publicKey } = sealEntries(
      ENTRIES,
      target.publicKey,
      "move-1",
    );
    expect(() =>
      openEntries(blob, publicKey, target.privateKey, "move-2"),
    ).toThrow("do not open");
    expect(() =>
      openEntries(blob, publicKey, newMoveKey().privateKey, "move-1"),
    ).toThrow("do not open");
    const changed = Buffer.from(blob);
    changed[changed.length - 1] = (changed.at(-1) ?? 0) ^ 1;
    expect(() =>
      openEntries(changed, publicKey, target.privateKey, "move-1"),
    ).toThrow("do not open");
  });
});
