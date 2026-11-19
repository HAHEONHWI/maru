import type { DatabaseSync } from "node:sqlite";
import type { EventFrame } from "@chaeyn/maru-protocol";
import { readAccount } from "../accounts/accounts.js";
import { readBot, readConversation } from "../bots/bots.js";
import type { StoredEvent } from "../db/database.js";
import { readDevice } from "../devices/devices.js";
import { readPresented } from "../models/store.js";

/**
 * The newest `seq` ever assigned, including rows the trim removed.
 * `sqlite_sequence` keeps it when `events` is empty.
 */
export function newestSeq(db: DatabaseSync): number {
  const row = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'events'").get();
  const value = row?.seq;
  return typeof value === "number" ? value : 0;
}

export type Resume = { readonly kind: "replay"; readonly after: number } | { readonly kind: "reset" };

/**
 * Where a client that applied `lastSeq` continues. `null` means it applied
 * nothing and wants only what happens next. A `seq` the log no longer holds
 * the next event for, or one from a different database, gets a `reset`.
 */
export function planResume(db: DatabaseSync, lastSeq: number | null): Resume {
  const newest = newestSeq(db);
  if (lastSeq === null) return { kind: "replay", after: newest };
  if (lastSeq > newest) return { kind: "reset" };
  if (lastSeq === newest) return { kind: "replay", after: lastSeq };
  const row = db.prepare("SELECT min(seq) AS oldest FROM events").get();
  const oldest = row?.oldest;
  if (typeof oldest !== "number" || oldest > lastSeq + 1) return { kind: "reset" };
  return { kind: "replay", after: lastSeq };
}

/**
 * The frame for one stored event, built from the row as it is now: `events`
 * keeps the type and the row id, not a copy of the payload (spec §2.11).
 * Null when this build has nothing to send for it.
 */
export function renderEvent(db: DatabaseSync, event: StoredEvent): EventFrame | null {
  const ref = event.ref;
  if (ref === null) return null;
  switch (event.type) {
    case "bot": {
      const bot = readBot(db, ref);
      const data = bot === null ? { change: "delete" as const, id: ref } : { change: "upsert" as const, bot };
      return { event: "bot", seq: event.seq, data };
    }
    case "conversation": {
      const conversation = readConversation(db, ref);
      return conversation === null ? null : { event: "conversation", seq: event.seq, data: conversation };
    }
    case "device": {
      const device = readDevice(db, ref);
      return device === null ? null : { event: "device", seq: event.seq, data: device };
    }
    case "account": {
      const account = readAccount(db, ref);
      const data = account === null ? { change: "delete" as const, id: ref } : { change: "upsert" as const, account };
      return { event: "account", seq: event.seq, data };
    }
    case "model": {
      const list = readPresented(db, ref, new Date());
      return list === null ? null : { event: "model", seq: event.seq, data: list };
    }
    default:
      return null;
  }
}
