import type { DatabaseSync } from "node:sqlite";
import type { EventFrame } from "@chaeyn/maru-protocol";
import { readAccount } from "../accounts/accounts.js";
import { readBot, readConversation } from "../bots/bots.js";
import { readConnection, readConnector } from "../connectors/connectors.js";
import { readPluginRecord } from "../plugins/install.js";
import { readProtocolMessage, readProtocolTurn } from "../conversations/messages.js";
import { newestSeq, type StoredEvent } from "../db/database.js";
import { readApproval } from "../approvals/store.js";
import { readDevice } from "../devices/devices.js";
import { readPresented } from "../models/store.js";

export { newestSeq };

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
    case "message": {
      const message = readProtocolMessage(db, ref);
      return message === null ? null : { event: "message", seq: event.seq, data: message };
    }
    case "turn": {
      const turn = readProtocolTurn(db, ref);
      return turn === null ? null : { event: "turn", seq: event.seq, data: turn };
    }
    case "connector": {
      const connector = readConnector(db, ref);
      const data = connector === null ? { change: "delete" as const, id: ref } : { change: "upsert" as const, connector };
      return { event: "connector", seq: event.seq, data };
    }
    case "connection": {
      const connection = readConnection(db, ref);
      const data = connection === null ? { change: "delete" as const, id: ref } : { change: "upsert" as const, connection };
      return { event: "connection", seq: event.seq, data };
    }
    case "plugin": {
      const plugin = readPluginRecord(db, ref);
      const data = plugin === null ? { change: "delete" as const, id: ref } : { change: "upsert" as const, plugin };
      return { event: "plugin", seq: event.seq, data };
    }
    case "approval": {
      const approval = readApproval(db, ref);
      return approval === null ? null : { event: "approval", seq: event.seq, data: approval };
    }
    case "notice": {
      const message = readProtocolMessage(db, ref);
      if (message === null || message.kind === "step") return null;
      const conversation = readConversation(db, message.conversation);
      if (conversation === null) return null;
      const bot = readBot(db, conversation.bot);
      if (bot === null) return null;
      const line = message.text.split("\n")[0] ?? "";
      return {
        event: "notice",
        seq: event.seq,
        data: {
          kind: "failed",
          bot: bot.id,
          conversation: conversation.id,
          seq: message.seq,
          title: bot.name,
          text: line.length > 0 ? line : "the turn failed",
        },
      };
    }
    default:
      return null;
  }
}
