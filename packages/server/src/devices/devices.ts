import { createPublicKey, randomUUID, verify, type KeyObject } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { helloSignedText, type Device } from "@chaeyn/maru-protocol";
import { appendEvent, withTransaction } from "../db/database.js";
import { text, textOrNull, type Row } from "../db/rows.js";
import { MethodError } from "../protocol/errors.js";
import type { PendingPairing } from "./pairing.js";

const ED25519_PUBLIC_KEY_BYTES = 32;

const DEVICE_COLUMNS = "id, name, kind, paired_at, last_seen_at, revoked_at";

export function readDevice(db: DatabaseSync, id: string): Device | null {
  const row = db.prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE id = ?`).get(id);
  return row === undefined ? null : toDevice(row);
}

export function listDevices(db: DatabaseSync): Device[] {
  return db
    .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices ORDER BY paired_at, id`)
    .all()
    .map((row) => toDevice(row));
}

/** Store the device a pairing code was issued for, with its public key. Returns the new device id. */
export function pairDevice(db: DatabaseSync, pending: PendingPairing, publicKey: string, now: string): string {
  return withTransaction(db, () => {
    const taken = db
      .prepare("SELECT id FROM devices WHERE public_key = ? AND revoked_at IS NULL")
      .get(publicKey);
    if (taken !== undefined) throw new MethodError("conflict", "this key is already paired");
    const id = randomUUID();
    db.prepare(
      "INSERT INTO devices (id, name, kind, public_key, paired_at) VALUES (?, ?, ?, ?, ?)",
    ).run(id, pending.name, pending.kind, publicKey, now);
    appendEvent(db, { type: "device", ref: id, createdAt: now });
    audit(db, now, "pairing-code", "device.pair", id);
    return id;
  });
}

/** Revoke a device. Revoking it again changes nothing. */
export function revokeDevice(db: DatabaseSync, id: string, actor: string, now: string): void {
  withTransaction(db, () => {
    const row = db.prepare("SELECT kind, revoked_at FROM devices WHERE id = ?").get(id);
    if (row === undefined) throw new MethodError("not_found", `no device ${id}`);
    if (text(row, "kind") === "primary") throw new MethodError("forbidden", "the primary device cannot be revoked");
    if (textOrNull(row, "revoked_at") !== null) return;
    db.prepare("UPDATE devices SET revoked_at = ? WHERE id = ?").run(now, id);
    appendEvent(db, { type: "device", ref: id, createdAt: now });
    audit(db, now, actor, "device.revoke", id);
  });
}

export type HelloCheck = { readonly ok: true } | { readonly ok: false; readonly code: "unauthorized" | "revoked" };

/** Check a device's signature over `helloSignedText(nonce)` against its stored key. */
export function checkHello(db: DatabaseSync, deviceId: string, nonce: string, signature: string, now: string): HelloCheck {
  const row = db.prepare("SELECT public_key, revoked_at FROM devices WHERE id = ?").get(deviceId);
  if (row === undefined) return { ok: false, code: "unauthorized" };
  const publicKey = textOrNull(row, "public_key");
  if (publicKey === null) return { ok: false, code: "unauthorized" };
  if (textOrNull(row, "revoked_at") !== null) return { ok: false, code: "revoked" };
  const signed = Buffer.from(helloSignedText(nonce), "utf8");
  if (!verify(null, signed, parsePublicKey(publicKey), Buffer.from(signature, "base64url"))) {
    return { ok: false, code: "unauthorized" };
  }
  db.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?").run(now, deviceId);
  return { ok: true };
}

/** A raw 32-byte Ed25519 public key in base64url, as the desktop identity (ADR 0006) exports it. */
export function parsePublicKey(publicKey: string): KeyObject {
  if (Buffer.from(publicKey, "base64url").length !== ED25519_PUBLIC_KEY_BYTES) {
    throw new MethodError("invalid_params", "publicKey must be a raw 32-byte Ed25519 key in base64url");
  }
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicKey }, format: "jwk" });
}

function audit(db: DatabaseSync, time: string, actor: string, action: string, target: string): void {
  db.prepare("INSERT INTO audit (time, actor, action, target) VALUES (?, ?, ?, ?)").run(time, actor, action, target);
}

function toDevice(row: Row): Device {
  const kind = text(row, "kind");
  if (kind !== "primary" && kind !== "joined" && kind !== "ssh" && kind !== "client") {
    throw new Error(`unknown device kind ${kind}`);
  }
  return {
    id: text(row, "id"),
    name: text(row, "name"),
    kind,
    pairedAt: textOrNull(row, "paired_at"),
    lastSeenAt: textOrNull(row, "last_seen_at"),
    revoked: textOrNull(row, "revoked_at") !== null,
  };
}

