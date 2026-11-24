import type { Subscriber } from "../protocol/hub.js";
import type { Caller } from "../protocol/dispatch.js";

/** Who wrote a document update: a device id, `local`, or `bot:<id>`. */
export function originOf(caller: Caller): string {
  if (caller.kind === "local") return "local";
  if (caller.kind === "device") return caller.id;
  return `bot:${caller.botId}`;
}

export function connectionOf(caller: Caller): Subscriber | null {
  if (caller.kind !== "device") return null;
  return caller.connection ?? null;
}
